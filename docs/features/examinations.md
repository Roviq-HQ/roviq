# Examinations & Report Cards

Institute-scope offline examinations: configurable grade schemes, exam terms, exams with a per-section/subject datesheet, bulk marks entry with range + lifecycle guards, computed section results with dense ranking, NEP topic-wise competency assessments, co-scholastic grades, and **term-aggregated report cards** rendered to downloadable PDFs. Module: `apps/api-gateway/src/institute/examination/`. UI: `apps/web/src/app/[locale]/institute/(dashboard)/examinations/`.

This is offline-exam management only — there is **no** online quiz/test-taking engine. Marks are entered by staff after a paper-based exam.

## Data model (12 tenant-scoped tables)

All spread `tenantColumns`, have an `institutes` FK on `tenant_id`, RLS via `tenantPolicies()`, and a `<table>_live` security-invoker view (reads go through the view, writes target the base table).

| Table                       | Purpose                                                                                                                                        | Key constraints                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `grading_schemes`           | A grade scheme (`SCHOLASTIC` or `CO_SCHOLASTIC`), e.g. "CBSE 9-Point". Optional `board` label, `isDefault` fallback flag                       | partial-unique name `(tenant_id, name) WHERE deleted_at IS NULL`                                                   |
| `grade_bands`               | One band of a scheme: `[minPercent,maxPercent]` percent → grade + grade point + descriptor + `isPassing`                                       | unique `(grading_scheme_id, grade) WHERE deleted_at IS NULL`; scholastic bands must tile 0–100 (service-validated) |
| `exam_terms`                | A term within an academic year (Term 1, Term 2…) with `weightInFinal` for the annual roll-up                                                   | unique `(tenant_id, academic_year_id, name) WHERE deleted_at IS NULL`                                              |
| `exams`                     | An exam master: type, term, grade scheme, dates, `weightInTerm`, status                                                                        | FK academic_year; `CHECK start_date <= end_date`; status drives the lifecycle                                      |
| `exam_schedules`            | Datesheet row: (exam, section, subject, component) → date/time/room/max marks/pass marks/invigilator                                           | unique cell `(exam_id, section_id, subject_id, component) WHERE deleted_at IS NULL`                                |
| `exam_marks`                | One student's marks for a datesheet row (obtained / absent / exempted)                                                                         | unique `(exam_schedule_id, student_id) WHERE deleted_at IS NULL`                                                   |
| `subject_topics`            | NEP learning outcome / topic for a subject (optionally per standard)                                                                           | unique `(subject_id, standard_id, code) WHERE deleted_at IS NULL`                                                  |
| `exam_topic_assessments`    | One student's competency for a topic in an exam (4-level)                                                                                      | unique `(exam_schedule_id, student_id, subject_topic_id) WHERE deleted_at IS NULL`                                 |
| `co_scholastic_areas`       | A co-scholastic domain (Discipline, Work Education…) with its grade scheme                                                                     | unique `(tenant_id, name) WHERE deleted_at IS NULL`                                                                |
| `co_scholastic_assessments` | One student's co-scholastic grade for a term                                                                                                   | unique `(co_scholastic_area_id, student_id, exam_term_id) WHERE deleted_at IS NULL`                                |
| `report_cards`              | Report-card template for a term (or annual): grade scheme + include toggles (`includeAttendance` / `includeCoScholastic` / `includeTopicWise`) | FK academic_year / exam_term; unique `(tenant_id, academic_year_id, name) WHERE deleted_at IS NULL`                |
| `report_card_instances`     | The immutable per-student snapshot (`payload` jsonb) + rollups (percentage, gpa, grade, rank, attendance, result_status)                       | unique `(report_card_id, student_profile_id) WHERE deleted_at IS NULL`                                             |

Enums (single source in `@roviq/common-types`, `UPPER_SNAKE`):

| Enum                  | Values                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ExamType`            | `UNIT_TEST`, `PERIODIC_TEST`, `MID_TERM`, `HALF_YEARLY`, `FINAL_TERM`, `ANNUAL`, `PRACTICAL`, `PRE_BOARD`, `BOARD`, `INTERNAL_ASSESSMENT`, `OTHER` |
| `ExamStatus`          | `DRAFT`, `SCHEDULED`, `MARKS_ENTRY`, `LOCKED`, `RESULTS_PUBLISHED`, `ARCHIVED`                                                                     |
| `AssessmentComponent` | `THEORY`, `PRACTICAL`, `INTERNAL`, `PROJECT`, `ORAL`                                                                                               |
| `GradingSchemeKind`   | `SCHOLASTIC`, `CO_SCHOLASTIC`                                                                                                                      |
| `CompetencyLevel`     | `BEGINNER`, `PROGRESSING`, `PROFICIENT`, `ADVANCED`                                                                                                |
| `ReportCardStatus`    | `DRAFT`, `GENERATED`, `PUBLISHED`, `ARCHIVED`                                                                                                      |
| `ResultStatus`        | `PASS`, `FAIL`, `COMPARTMENT`, `ABSENT`, `PENDING`                                                                                                 |

## State machines (`@roviq/common-types`)

- `EXAM_STATE_MACHINE`: `DRAFT → SCHEDULED → MARKS_ENTRY → LOCKED → RESULTS_PUBLISHED → ARCHIVED`. `LOCKED` can reopen to `MARKS_ENTRY` (correction window); any non-terminal state can jump straight to `ARCHIVED`. Enforced by named transitions, never a raw `updateStatus`.
- `REPORT_CARD_STATE_MACHINE`: `DRAFT → GENERATED → PUBLISHED → ARCHIVED`. `generate` flips `DRAFT → GENERATED`; `GENERATED` can also fall back to `DRAFT` (regenerate); `publish` flips `GENERATED → PUBLISHED`.

Forbidden transitions throw `BusinessException(ErrorCode.INVALID_STATE_TRANSITION)` (HTTP 422).

## Services

- `examination-grading.service.ts` — **pure** grading + aggregation math (no DB): `percentage`, `gradeForPercent`, `subjectResult` (sum-of-components, absent-aware; an exempted component is left out, and a subject with every component exempted is marked `isExempted` with no grade or grade point), `weightedTermPercentage` (Σ pct·weight / Σweight; see "Absent, exempted and not entered" below), `gpa`, `denseRank` (1,1,2 ties), `overallResult` (an exempted subject is left out; PENDING when no subject is left, ABSENT when every subject was missed; otherwise a subject missed or not passed counts as not passed, as the boards rule: none → PASS, 1–2 → COMPARTMENT, more → FAIL), and `assertValidScholasticBands` (bands must tile 0–100 with no gaps/overlaps).
- `examination-config.service.ts` — grade schemes + bands (scholastic bands validated on create/replace), exam terms, NEP subject topics, co-scholastic areas. `deleteGradingScheme` blocks while referenced (`GRADING_SCHEME_IN_USE`).
- `examination.service.ts` — exam master CRUD, **named lifecycle transitions** via `EXAM_STATE_MACHINE`, and the datesheet (schedule add/update/remove). Soft-delete/restore.
- `examination-marks.service.ts` — `getMarksSheet` (section roster merged with existing marks), `enterMarks` (only while `MARKS_ENTRY` else `EXAM_NOT_IN_MARKS_ENTRY`; every mark range-checked `0..maxMarks` else `EXAM_MARKS_OUT_OF_RANGE`), `computeSectionResults` (per-subject component aggregation → grade from the exam's scheme → GPA → overall result → dense rank), and topic / co-scholastic upserts. A topic assessment is stored only while the exam is `MARKS_ENTRY` and for a topic of the paper's own subject (`NOT_FOUND` otherwise).
- `report-card-generation.service.ts` — for a term-targeted card, aggregates every non-DRAFT/non-ARCHIVED exam in the term (weighted by `weightInTerm`), grades the aggregate, pulls attendance % over the exam span (when `includeAttendance`), folds in NEP topic-wise competency (when `includeTopicWise`) and co-scholastic grades (when `includeCoScholastic`), and persists one immutable `payload` snapshot per student with a dense rank. It refuses with `REPORT_CARD_MARKS_ENTRY_OPEN`, before anything is written, while an exam it counts has not finished marks entry (`SCHEDULED` or `MARKS_ENTRY`; finished means `LOCKED` or `RESULTS_PUBLISHED`), because a paper with no marks would count as zero; the error's `examIds` extension lists those exams, comma-separated. Re-runnable (upsert); flips a `DRAFT` card to `GENERATED`. `publish` flips `GENERATED → PUBLISHED` and stamps every instance.
- `report-card-pdf.service.ts` — renders an instance's snapshot to a **real downloadable PDF** (pdfkit, A4 portrait: header + summary, scholastic table, NEP topic-wise block, co-scholastic table, remarks, footer). Returns a `Buffer`; the resolver base64-encodes it. Follows the EE invoice-PDF / timetable-PDF pattern.
- `report-card.service.ts` — report-card CRUD + delegates `generate`/`publish`; `listOwn` answers a student's own published cards, or those of the children a guardian is linked to.

### Absent, exempted and not entered

The exam result (`subjectResult`) and the term figure of a report card (`weightedTermPercentage`) follow one rule:

- **Absent** counts as zero out of its maximum: a missed paper inside an exam's subject total, and a missed exam in the term figure with its full `weightInTerm`; the card's list of exams under a subject marks that exam `isAbsent` and the PDF shows it as AB. A subject missed in every paper is marked absent (shown as AB, no grade); a subject missed in every exam of the term likewise, with a term figure of 0.
- **Exempted** is left out: its maximum and its weight are not counted. A subject exempted in every paper, or in every exam of the term, is marked exempted and takes no part in the overall result.
- **No mark entered** (neither marks, absent nor exempted) counts as zero out of the paper's maximum, and the subject is not marked absent.
- An exam of the term with no paper of a subject is not part of that subject's term figure.

The overall percentage of a report card is the mean of its subjects' term figures, exempted subjects left out; its grade, rank and result status are taken from those figures.

## GraphQL surface (institute scope)

Both resolvers guard with `@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)`. Each operation carries a granular `@CheckAbility({ action, subject })` — `read`/`create`/`update`/`delete`/`manage` against `GradingScheme` | `Exam` | `ReportCard` (not blanket `manage`).

**Grading & config** — Queries: `gradingSchemes`, `gradingScheme`, `examTerms`, `subjectTopics`, `coScholasticAreas`. Mutations: `createGradingScheme`, `updateGradingScheme`, `replaceGradeBands`, `deleteGradingScheme`, `createExamTerm`, `updateExamTerm`, `deleteExamTerm`, `createSubjectTopic`, `deleteSubjectTopic`, `createCoScholasticArea`, `deleteCoScholasticArea` (config mutations require `manage`).

**Exams & marks** — Queries: `examsList` (paginated, filters `examTermId` / `status` / `sectionId` / `search`), `exam`, `examDatesheet`, `examMarksSheet` and `examResults` (`read_marks`), `myMarksEntryTasks` (`enter_marks`), `myMarksSections` (`read_marks`). Mutations: `createExam` (`create`), `updateExam` (`update`), **`scheduleExam` / `openExamMarksEntry` / `lockExam` / `publishExamResults` / `archiveExam`** (named transitions, `update`), `deleteExam` (`delete`), `restoreExam` (`manage`), `addExamSchedule` / `updateExamSchedule` / `removeExamSchedule` (`update`), `enterExamMarks` (`enter_marks`, returns the saved count), `enterTopicAssessments`, `enterCoScholasticAssessments` (`enter_marks`, return the upserted count).

`myMarksEntryTasks` lists every paper of the exams in `MARKS_ENTRY` that the caller may enter marks for, each with the exam, the section, the subject, the component, `maxMarks`, `passMarks`, the number of students on the roster (`studentCount`) and the number with a mark, an absence or an exemption entered (`enteredCount`). A client reads it once to offer what can be entered now; the papers of one subject in one section are its parts (theory, practical, internal…). `examResults` gives each subject its `components`: the parts the total is made of, each with its own `maxMarks`, `passMarks` and the student's mark.

`myMarksSections` lists the sections of the active academic year whose marks the caller may read, each with its year, `sectionLabel`, `sectionName` and `standardName`, in standard and section order. A client reads it to offer the sections whose results it can show.

**Report cards** — Queries: `reportCards`, `reportCard`, `reportCardInstances`, `reportCardInstance`, `myReportCards` (signed-in student or guardian), **`reportCardPdf`** (arg `instanceId`, base64 `String`). Mutations: `createReportCard`, `updateReportCard`, `deleteReportCard`, `generateReportCards` (returns the instance count), `publishReportCards` (returns the published count) — all `manage`.

## CASL

Subjects `Exam`, `GradingScheme`, `ReportCard`. `manage` on all three is granted to `principal`, `vice_principal`, `academic_coordinator`, and `exam_coordinator` (plus `institute_admin` via `manage:all`). Marks entry is an action of its own, `enter_marks` on `Exam`, apart from running an exam: `enterExamMarks`, `enterTopicAssessments` and `enterCoScholasticAssessments` check it, and `manage:Exam` covers it. `subject_teacher` and `class_teacher` get `read:Exam` and `enter_marks:Exam` with the condition `sectionSubject ∈ $user.assignedSectionSubjects`: the (section, subject) pairs of the teacher's periods in an `ACTIVE` timetable, read from the database on each request (`MembershipAbilityRepository.findReadAssignments`; the key is `sectionSubjectKey`). `ExaminationMarksService.assertMayEnterMarks` checks every paper before the first write and answers `FORBIDDEN`; `myMarksEntryTasks` applies the same rule to each paper and lists only those it admits. A co-scholastic grade has no subject, so a teacher enters none. Being a section's class teacher gives no marks entry by itself: a class teacher enters the marks of the subjects they teach in the timetable, like any teacher. Reading marks is an action of its own too, `read_marks` on `Exam`, because the marks sheet and the results name each student: `examMarksSheet` and `examResults` check it (both declare `rows: 'scoped'`), and `manage:Exam` covers it. `subject_teacher` and `class_teacher` get it with the condition `sectionId ∈ $user.assignedSections`, the same sections its `read:Student` rule admits: each section where the teacher has a period in an `ACTIVE` timetable (a period without a subject included) or is the class teacher. `ExaminationMarksService.assertMayReadMarks` checks the paper's section (`examMarksSheet`) or the `sectionId` argument (`examResults`) after the paper or exam is found, and answers `FORBIDDEN`; `myMarksSections` applies the same rule to each section of the active academic year and lists only those it admits, so a role whose rule has no condition gets every section; a section of another institute answers like a section of no row. Report-card generation reads the results without this check: its operation requires `manage:ReportCard`. A role that holds only `read:Exam` reads exams and datesheets but no marks or results. `read:ReportCard` is granted to `student` and `parent` with conditions: a student reads their own published cards, a parent their linked children's. The instance queries (`reportCardInstances`, `reportCardInstance`, `reportCardPdf`) apply those conditions through `repositories/report-card-scope.ts`, so another student's or an unpublished card answers `REPORT_CARD_NOT_FOUND`. `reportCards` and `reportCard` return to such a caller only a report card that holds an instance they may read; any other answers `REPORT_CARD_NOT_FOUND`. `myReportCards` returns the published cards the same conditions admit, of the caller's own student profile and of the children their guardian profile is linked to (a link whose access is closed is left out), so staff get none. The sidebar shows "My report cards" when every `read ReportCard` rule of the viewer has conditions and the staff page when one has none (`reach` on the nav ability, `docs/frontend.md`). All six declare `rows: 'scoped'` (`docs/auth.md` → "CASL Authorization"). Both directions are enforced by `apps/api-gateway/src/__tests__/ability-coverage.spec.ts`.

## Frontend

`apps/web/src/app/[locale]/institute/(dashboard)/examinations/`:

- `page.tsx` — exam list (per academic year) + create dialog.
- `[examId]/page.tsx` — exam detail: datesheet builder, lifecycle controls, marks-entry grid dialog; the link to the results page shows to a role with `read_marks`.
- `[examId]/results/page.tsx` — computed results of one section; the section picker offers only the sections the viewer may read marks of, and a refused section shows the copy in `examinations.results.errors`.
- `grading-schemes/page.tsx` — scheme + band editor (defaults to CBSE 9-point).
- `report-cards/page.tsx` — report-card create, generate-for-section, publish, instances table, per-student PDF download. A refused generate shows an alert in the card's panel, beside the Generate button, until the next press; for `REPORT_CARD_MARKS_ENTRY_OPEN` it names the open exams of the term, each linked to its exam page.
- `use-examinations.ts` — the feature's GraphQL hooks.

i18n namespace `examinations` (`apps/web/messages/{en,hi}/examinations.json`). Nav slugs `examinations` / `reportCards` / `gradingSchemes` live in the **Academic** sidebar group. Testid group `instituteExaminations` in `@roviq/ui/testing/testid-registry`.

## Events

NATS event emission (`EVENT_PATTERNS.EXAM.*` / `REPORT_CARD.*`) is **not yet wired** — tracked as deferred work. There is no `EXAM`/`REPORT_CARD` stream registered and no `eventBus.emit` in any examination service. All mutations are transactional + RLS-scoped; cross-service consumers do not yet observe exam/report-card changes.

## Tests

- Unit: `examination-grading.service.spec.ts` (the pure math) and `report-card-generation.service.spec.ts` (the term figure of a generated card, and the refusal while an exam of the term has not finished marks entry).
- E2E API: `e2e/api-gateway-e2e/src/examination.api-e2e.spec.ts` — full pipeline (scheme + band validation → exam lifecycle → marks range/lifecycle guards → results + rank → term-aggregated report card → published PDF) plus auth/scope rejection and cross-tenant isolation.
- E2E UI: `e2e/web-institute-e2e/src/examinations.e2e.spec.ts` — the Playwright walkthrough across the examination pages.

## Demo seed data

`seedExaminations` (`libs/database/src/seed/demo/examinations.ts`) populates Institute 1 so every examination screen renders real data out of the box. It is idempotent (fixed `SEED_IDS` + `onConflictDoNothing`) and targets the **populated section** (`pickPopulatedSection` — the section with the most enrolled students, so marks/rosters are meaningful), using up to 3 subjects taught in that standard. It creates:

- **Grading schemes + bands** — a default `SCHOLASTIC` "CBSE 9-Point" scheme (board `CBSE`) with the 8 standard bands `A1…E` tiling 0–100 (A1 = 91–100 @ 10 GP down to E = 0–32 @ 0 GP, non-passing), and a default `CO_SCHOLASTIC` "Co-Scholastic A–E" descriptive scheme (grades A–E, no numeric range).
- **Terms** — `Term 1` (sequence 1) and `Term 2` (sequence 2), each `weightInFinal` 50.
- **A published Mid-Term exam** — "Mid Term Examination" (`type: MID_TERM`, `status: RESULTS_PUBLISHED`, the CBSE scheme, May 4–10 2026, `weightInTerm` 100) with a 3-row `THEORY` datesheet (max 100, pass 33, Hall A) and `exam_marks` for every enrolled student — marks are staggered per student so dense-rank produces distinct totals, and the last enrolled student is absent in the third subject.
- **NEP topics** — two `subject_topics` ("Number Sense", "Problem Solving") on the first subject, with learning outcomes.
- **Co-scholastic areas** — "Discipline" and "Work Education", both on the co-scholastic scheme.
- **A Term-1 report-card template** — "Term 1 Report Card" in `DRAFT`, targeting Term 1, with `includeAttendance` / `includeCoScholastic` / `includeTopicWise` all on. Instances are **not** pre-generated — staff generate and publish them from the report-cards page. Term 1 also holds "Unit Test 1" in `MARKS_ENTRY`, so generating is refused until that exam's marks are locked.

The timetable seeder targets the same populated section for a coherent demo (see `docs/features/timetable.md`).
