# Student Management

## Overview

The student management module (Linear issue **ROV-167**) provides the institute-scoped CRUD, search, enrollment, and lifecycle surface for student records. The primary users are institute admins, receptionists, and class teachers who need to admit, enroll, edit, transition, and search students from the institute portal. All data is tenant-scoped via `withTenant()` and subject to RLS; platform admins access student rows via `withAdmin()` for cross-tenant operations only.

## Routes

| Route                               | Component                                                                                                  | Purpose                                                                     | CASL ability     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------- |
| `/institute/people/students`        | [page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/people/students/page.tsx>)               | Student list with filters, search, bulk actions                             | `read Student`   |
| `/institute/people/students/new`    | [new/page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/people/students/new/page.tsx>)       | Admit new student wizard                                                    | `create Student` |
| `/institute/people/students/[id]`   | [[id]/page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/people/students/[id]/page.tsx>)     | Student detail tabs (Profile, Academics, Guardians, Documents, Fees, Audit) | `read Student`   |
| `/institute/people/students/import` | [import/page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/people/students/import/page.tsx>) | Import students from a CSV file                                             | `create Student` |

## GraphQL surface

| Operation                    | Type         | Returns                      | CASL guard              |
| ---------------------------- | ------------ | ---------------------------- | ----------------------- |
| `listStudents`               | Query        | `StudentConnection`          | `read Student`          |
| `getStudent`                 | Query        | `Student`                    | `read Student`          |
| `createStudent`              | Mutation     | `Student`                    | `create Student`        |
| `updateStudent`              | Mutation     | `Student`                    | `update Student`        |
| `deleteStudent`              | Mutation     | `Boolean`                    | `delete Student`        |
| `transitionStudentStatus`    | Mutation     | `Student`                    | `update Student`        |
| `listStudentAcademics`       | Query        | `[StudentAcademic!]!`        | `read Student`          |
| `listStudentGuardians`       | Query        | `[Guardian!]!`               | `read Student`          |
| `listStudentDocuments`       | Query        | `[UserDocument!]!`           | `read Student`          |
| `listStudentIdentifiers`     | Query        | `[StudentIdentifierModel!]!` | `read Student`          |
| `setStudentIdentifier`       | Mutation     | `StudentIdentifierModel`     | `update Student`        |
| `removeStudentIdentifier`    | Mutation     | `Boolean`                    | `update Student`        |
| `enrollStudent`              | Mutation     | `StudentAcademic`            | `update Student`        |
| `updateStudentSection`       | Mutation     | `StudentAcademic`            | `update Student`        |
| `setPromotionDecisions`      | Mutation     | `Int` (rows updated)         | `update Student`        |
| `changeStudentClass`         | Mutation     | `ID` (the year record)       | `update Student`        |
| `removeStudentFromYear`      | Mutation     | `Boolean`                    | `update Student`        |
| `renumberSectionRollNumbers` | Mutation     | `Int` (students numbered)    | `update Student` (rows) |
| `updateStudentRollNumber`    | Mutation     | `StudentAcademic`            | `update Student` (rows) |
| `studentStatistics`          | Query        | `StudentStatistics`          | `read Student`          |
| `studentUpdated`             | Subscription | `Student`                    | `read Student`          |

Resolvers live under [apps/api-gateway/src/institute/student/](<../../apps/api-gateway/src/institute/student/>) and are decorated with `@InstituteScope()`.

A status change, through `transitionStudentStatus` or `updateStudent` with `academicStatus`, is
checked against `STUDENT_ACADEMIC_STATE_MACHINE` and emits `STUDENT.statusChanged` (from, to)
as soon as the student row is written; a leaving status also emits `STUDENT.left`. Issuing an
original TC sets `TRANSFERRED_OUT` in the issue's transaction and emits both after it commits.
Dynamic groups whose rules use `academic_status` are then re-resolved on their next read
([events](../guides/events.md)).
Every `updateStudent` emits `STUDENT.updated` with the whole student and `changedFields`, the input
fields it set; groups whose rules use one of those fields are re-resolved the same way.

## Database schema

- [`student_profiles`](<../../libs/database/src/schema/user-profiles/student-profiles.ts>) — core student row with admission no, status enum, `search_vector` for FTS.
- [`student_academics`](<../../libs/database/src/schema/user-profiles/student-academics.ts>) — per-academic-year enrollment (standard, section, roll number).
- [`student_guardian_links`](<../../libs/database/src/schema/user-profiles/student-guardian-links.ts>) — link table (read-only from student service; writes via guardian service).
- [`tenant_user_profiles`](<../../libs/database/src/schema/user-profiles/tenant-user-profiles.ts>) — the institute's own copy of the student's name, demographics and picture; joined on user and tenant. `user_profiles` is the account-level profile and is not read here (see `docs/auth.md` → "People and phone numbers").
- [`user_identifiers`](<../../libs/database/src/schema/user-profiles/user-identifiers.ts>) — the institute's identity numbers of a person, one per type.
- [`user_documents`](<../../libs/database/src/schema/user-profiles/user-documents.ts>) — the institute's documents of a person (birth certificate, Aadhaar card), with their pages in `user_document_files`. Read and written as the institute; its document of a student who also studies elsewhere is not the other institute's. The scans are files the institute owns.

All tables spread `tenantColumns` and use `tenantPolicies()` for RLS + admin bypass + soft-delete filter.

## Identity numbers

The Profile tab of the student page has a card with the numbers the institute recorded for the
student (Aadhaar, PAN, APAAR, PEN, board numbers). They are the institute's own: another institute
of the same person neither reads them nor learns that they exist.

- **Aadhaar and PAN** are stored encrypted (`IDENTITY_ENCRYPTION_KEY`) with a keyed fingerprint and a
  mask: `XXXX-XXXX-2346`, `XXXXXX234F`. No operation returns the full number, and nothing in the
  gateway decrypts it. The stored value is bound to the institute, the person and the type, and names
  the version of the key that sealed it: moved to another row it does not open. The institute's
  database role writes it and cannot read it. The other types are stored and shown readable.
- **Reading** follows the student's row rule and needs the `identifiers` field of `Student`
  (`FORBIDDEN`): a role whose rule lists its fields, such as the nurse and the receptionist, does not
  hold it. Aadhaar and PAN are left out for a caller without the `aadhaar` or `pan` field. Family,
  class teachers (their sections) and roles that read the whole student see the other numbers in full.
- **Recording and removing** need a student the caller may read, and the same fields to read and to
  update (`FORBIDDEN`). Fields are checked on the student's row, so a rule may grant one for some
  sections only. The student and a linked guardian are refused whatever role they hold
  (`IDENTIFIER_OWN_FAMILY`), and in an impersonation session so is the person behind it. A view-only
  session writes nothing.
- An Aadhaar or PAN number typed as another type, or in "Issued by", is refused
  (`IDENTIFIER_HOLDS_SENSITIVE`). An APAAR has Aadhaar's length, so it is refused only when it is the
  Aadhaar of a person of the institute, and only for a caller who may record Aadhaar. An Aadhaar is
  refused when it is an APAAR of the institute. The two types share one lock, so two writes at once
  cannot both pass.
- The formats are in [`identity-numbers.ts`](../../libs/shared/common-types/src/lib/identity-numbers.ts):
  `IDENTIFIER_INVALID` for a wrong format, `IDENTIFIER_CHECKSUM_INVALID` for a wrong Aadhaar check
  digit. The web form applies the same rules.
- One person in an institute has an Aadhaar or PAN: a second one gets `IDENTIFIER_ALREADY_USED`, which
  names nobody. Deleting a student keeps the number taken: restore the student, remove the number,
  delete again.
- Removing a number clears it and frees it. The row stays as the record of the removal: who removed it
  and when, the type, "Issued by" and the dates. A number recorded
  afterwards is a new row: the application does not fill a removed one.
- Setting a type that is already recorded replaces it; it is then unverified. "Issued by" and the dates
  stay when they are left out, and null clears them.
- The typed number and "Issued by" are masked in the audit log, and no error text or log line carries
  the number. Both mutations appear in the student's Audit tab (`@AuditEntity`).

## Creating a student

`createStudent` reads the academic year, the standard and the section under the caller's
institute before it writes anything: the standard must be of the year and the section of the
standard. Otherwise it answers `ACADEMIC_YEAR_NOT_FOUND`, `STANDARD_NOT_FOUND` or
`SECTION_NOT_FOUND` and no user, membership or profile is created.

Every student is a new account (users, phone, account profile, written as the platform role).
Then one institute transaction, [`admitStudent`](../../apps/api-gateway/src/institute/student/repositories/admit-student.ts),
writes everything else: it checks the year and class again (they can be deleted after the first
check), then inserts the membership, the institute's profile copy, the student profile with its
admission number and the first year record. A failure anywhere rolls all of it back. The account
made for it is then removed with `IdentityService.discardNewUser`, which deletes only an account
that has no membership of any scope and never changed its password. `createStudent`, bulk import
(one transaction per row, roll number included) and the admission workflow (one `admitStudent`
activity; a retry finds the account by the application's placeholder email and, after a
committed attempt, that attempt's student) all use it. The `STUDENT.admitted` event is emitted
only after the transaction commits.

`createStudent` can take the student's guardian in `guardian`, which also needs `create Guardian`:
either `guardianProfileId`, a guardian already in the institute, or `newGuardian`, with the
relationship and whether they are the primary contact (default yes). The guardian's rows and the
link are written in the same transaction
([`admitWithGuardian`](../../apps/api-gateway/src/institute/student/repositories/admit-with-guardian.ts)):
a refusal (`GUARDIAN_NOT_FOUND`, `EMAIL_TAKEN`, or one of the student's own) leaves no student, no
guardian and no account. A new guardian is always a new account, and their sign-in details are
sent after the commit, by the rules of `createGuardian`. The form asks for it in its Guardian
section, hidden from people without `create Guardian`; the form's saved draft leaves the guardian
out. Of the default roles, `institute_admin`, `principal`, `vice_principal` and `admin_clerk` hold
`create Guardian`. The choice of a guardian already in the institute searches with `listGuardians`,
so the form offers it only to people who also hold `read Guardian`: of the default roles, the same four.

`bulkCreateStudents` makes the same read before it claims the uploaded file or starts the
import workflow, with the same three codes. `deleteStudent` answers `STUDENT_NOT_FOUND` for a
student that is not in the institute. It also ends the student's membership of the institute when
this was the last profile that used it, and `restoreStudent` brings the same membership back
(`docs/auth.md` → "Leaving an institute").

## Admission numbers

Generated by [`nextAdmissionNumber`](<../../apps/api-gateway/src/institute/student/admission-number.sequence.ts>) for `createStudent`, the admission workflow and bulk import rows without a number, inside the same transaction as the `student_profiles` insert. A failed admission rolls the counter back, so a failure leaves no gap.

- `institute_configs.admission_number_config.prefixes` maps a standard's `numeric_order` to a prefix. Every distinct prefix is its own series (`tenant_sequences` row `adm_no:{prefix}`; `adm_no:` is the unprefixed series). For example, `{ "-3": "K-", "-2": "K-", "-1": "K-", "1": "K-" }` with `no_prefix_from_class: 2` gives `K-0001…` for Nursery–Class 1, and a separate `0001…` series from Class 2.
- A series row is created by the first admission that needs it; nothing is seeded when an institute is set up.
- `{prefix}`, `{year}` and `{value:0Nd}` in `format` are filled on every call, so `{year}` follows the current academic year. Counters don't reset per year.
- Institutes that issued numbers before per-prefix series (from the old shared `adm_no` counter) start each new series after that counter's value, so old numbers never repeat.
- A generated number that a live student already holds is not issued: the counter moves to the highest number of the series held by a live student, and the next one is taken, so an imported register of any size is crossed in one step. The admission is refused with `ADMISSION_NUMBER_SERIES_EXHAUSTED` after 1,000 tries, or when the counter is at the bigint limit.
- A number the institute supplies (a bulk import row's `admission_number`) is stored as given. When it is exactly what the student's own series would print, that series' counter is raised to it (`GREATEST`, in the same transaction), so later numbers continue after it. A number of another prefix, another year or another shape (`OLD-17`, `2026/42` under `{value:04d}`) moves no counter, and neither does a serial more than two digits longer than the padding (`{value:04d}` accepts up to 999,999; an unpadded `{value}` counts as four digits), so one typo cannot push the series out of range.
- Two admissions saving the same number at the same moment: a supplied number is refused with `ADMISSION_NUMBER_TAKEN` (bulk import reports the row as skipped, like a number it found taken before saving); a generated number is replaced by the next free one.
- The pure parts (prefix, year, series name, formatting, reading a number back) live in [`libs/database/src/sequences/admission-number.ts`](<../../libs/database/src/sequences/admission-number.ts>), shared with the seed.

## Roll numbers

A roll number belongs to a student's year record (`student_academics.roll_number`) and is unique
among the live records of one section in one year: the partial unique index
`uq_student_academics_section_roll` refuses a second holder for every role, and a write that hits
it answers `ROLL_NUMBER_TAKEN` (HTTP 409) with the holder's `holderStudentProfileId` in the error's
extensions.

- **Give roll numbers.** With a class and a section chosen, the students list shows a Roll no.
  column and, for `update Student`, a **Give roll numbers** action. It calls
  `renumberSectionRollNumbers(input: { sectionId, academicYearId, order })`: the section's
  students whose status is `ENROLLED` get `1`, `2`, `3` … and every other record of the section
  loses its number. `order` is `NAME` (first then last name, in the institute's default language,
  English as fallback; the default), `ADMISSION_NUMBER`, `GIRLS_FIRST` or `BOYS_FIRST` (each
  gender by name). The present numbers are cleared before the new ones are written, so a renumber
  never collides with itself. The section's counter (`tenant_sequences` row
  `roll_no:<sectionId>:<yearId>`) is set to the count, and the audit row names the section and
  the order.
- **Change one number.** The current year's record on the student's page has a Roll number field
  (`updateStudentRollNumber(input: { studentAcademicId, rollNumber, version })`): 1 to 10 letters
  and digits, trimmed; empty removes it (`VALIDATION_FAILED` otherwise, `CONCURRENT_MODIFICATION`
  for a stale `version`). A taken number is shown under the field with a link to its holder.
- **Next number.** A bulk import row, and a student moved by a section or class change into a
  section that already has numbers, gets the next free number of the counter, as plain digits; a
  number someone typed is skipped. A section or class change into a section without numbers
  clears the number.
- **Years.** Both mutations work in an `ACTIVE` or `PLANNING` year; a `COMPLETING` or `ARCHIVED`
  year answers `ACADEMIC_YEAR_CLOSED`. A role whose `update Student` rule is limited to some
  sections (`rows: 'scoped'`) is refused (`FORBIDDEN`) outside them. Section, year and record ids
  of another institute answer `SECTION_NOT_FOUND`, `ACADEMIC_YEAR_NOT_FOUND` and
  `STUDENT_ACADEMIC_NOT_FOUND`.
- **Sorting.** Roll numbers that are only digits sort as numbers (2 before 10), then the others
  as text, then students without one ([`numericTextOrder`](../../libs/database/src/roll-number.ts)):
  the students list sorted by `rollNumber` and the examination section roster use it.

## Multi-language names

`firstName` and `lastName` are stored as `i18nText` jsonb (`{ "en": "Raj", "hi": "राज" }`). Forms use `<I18nInput>` from `@roviq/ui` with the `i18nTextSchema` from `common/validators.ts` (English required, other locales optional per tenant `supportedLocales`). Reads resolve via `useI18nField()` with fallback chain `current → en → first available`. Multilingual full-text search runs through `search_vector @@ plainto_tsquery('simple', query)`, indexed per student row so `"राज"` and `"Raj"` both resolve the same record.

## Frontend patterns

- DataTable with `stickyFirstColumn` + `skeletonRows={8}` ([IXABI], [IMUXO])
- WindowedPagination with `1–25 of 243` window + page-size selector ([INREX])
- nuqs URL state for every filter — standard, section, status, search ([JSUFS])
- Floating bottom-sticky bulk action bar for multi-select actions ([JABGL])
- Optimistic concurrency via `version` field passed to `updateStudent`
- DD/MM/YYYY date format via `useFormatDate()` ([GYATP])
- `<EntityTimeline>` for the audit tab consuming `auditLogs` query
- The Profile tab is a form only for roles with `update Student`. Other roles see it as text ([FVOLK]), with no local draft, and a field their role may not read is left out rather than shown empty: the server returns it as null ([`student-profile-read-only.tsx`](<../../apps/web/src/app/[locale]/institute/(dashboard)/people/students/[id]/student-profile-read-only.tsx>))

## Year-end promotion

1. **Record the result.** On the students list, select students and pick **Year-end result**
   in the bulk bar: Promote, Detain, Completed final class or Clear (back to undecided). This
   calls `setPromotionDecisions(input: { studentAcademicIds, status })` on the students'
   current-year rows: 1 to 500 ids, all or nothing (`STUDENT_ACADEMIC_NOT_FOUND` if any id is
   not a live row of this institute, then `PROMOTION_DECISION_LOCKED` if any row is
   `TRANSFERRED`), `TRANSFERRED` refused as input. A status other than `PROMOTED`
   clears `promoted_to_standard_id`. The list shows a badge for Promoted, Detained and Completed.
2. **Preview.** Activating the next academic year opens a dialog that reads
   `academicYearRolloverPreview(academicYearId)` (`update AcademicYear`): how many students
   move up, stay, complete the final class, are not carried over or are already placed, and a
   warning for students whose class has no section in the new year. Below the counts a table
   has one row per section of the active year: its students, the section they go to, and that
   section's size after the rollover against the institute's hard limit
   (`sectionStrengthNorms.hardMax`, 45 when not set). The admin can pick another section of the
   same class for a whole section; the choice is saved at once with
   `setRolloverSectionMap(input: { academicYearId, entries: [{ fromSectionId, toSectionId }] })`
   (`update AcademicYear`; `toSectionId: null` goes back to the name rule) and is stored in
   `year_rollover_section_map` for the year being activated. Sections that would go over the
   limit are listed in a warning. The rollover places the students anyway: capacity never
   blocks an activation.
3. **Activate.** The `ACADEMIC_YEAR.activated` consumer places the students by the same rule
   (`docs/guides/events.md` → "Year-end promotion rule"). Undecided students move up one level
   (they stay in a COACHING institute); detained students stay; completed and transferred
   students get no row. Each student goes to the section the admin chose for their old
   section, else keeps their section name where the new class has it (5-B goes to 6-B),
   otherwise goes into the new class's first section.

Pre-primary classes use levels below 1 (Nursery -3, LKG -2, UKG -1; from -5), so they move
up into Class 1 like any other level. A section that still has students cannot be deleted
(`SECTION_HAS_STUDENTS`), and enrolling a student twice in one year fails with
`STUDENT_ALREADY_ENROLLED`.

## Section hard maximum

A section holds up to the institute's hard maximum (`sectionStrengthNorms.hardMax`, 45 when not
set). One rule, `capacityOverrideReason` in `section-norms.ts`, decides a placement into a section
that already has that many `ENROLLED` students, on the strength read under the section lock:

- the institute's `exemptionAllowed` is off: refused with `SECTION_EXEMPTIONS_NOT_ALLOWED`, with or
  without a reason;
- it is on (the default): refused with `SECTION_CAPACITY_EXCEEDED` until an `overrideReason` is
  given (trimmed, at most 500 characters). The reason is stored in
  `student_academics.capacity_override_reason` (a CHECK refuses a blank or longer one); a placement
  into a section with room stores NULL, also when it moves a student out of a full one.

`enrollStudent`, `updateStudentSection`, `changeStudentClass` and `createStudent` take the reason;
the new-student form asks for it only after the first refusal, and the bulk section change sends
one reason for every selected student and lists each distinct refusal after the count. A reason
longer than 500 code points is `VALIDATION_FAILED`. Bulk import has no reason, so a row for a full
section is refused (`field: 'section_id'`).

`approveApplication` applies the rule when the applicant is approved, while the approver can
answer: it takes the same `overrideReason`, and the approve dialog asks for it only after the
first refusal. The admission workflow carries the reason and applies the rule again under the
section lock; when the section filled up after the approval and no reason covers it, the workflow
fails without writing, the application stays `FEE_PAID`, and the next approval tells the approver.

Two paths do not apply the rule:

- the year rollover never blocks an activation (above);
- a status change back to `ENROLLED` (`transitionStudentStatus`, `updateStudent` with
  `academicStatus`) counts the student again in the section they already hold, even past the hard
  maximum: refusing would leave them without a place. No reason is stored.

## Section capacity warning

Every path that places a student in a section, or makes a placed student count again, can send it:

- `enrollStudent`, `updateStudentSection` and `changeStudentClass` (`StudentAcademicService`);
- `createStudent` (`StudentService.create`);
- a status change back to `ENROLLED` (`transitionStudentStatus`, or `updateStudent` with
  `academicStatus`), for each section the student is placed in;
- the admission workflow (`admitStudent` activity);
- bulk import (`insertBatch` activity), once per row.

The write's own transaction locks the section rows (`FOR NO KEY UPDATE` in ascending id order, as
the `refresh_section_strength` trigger does), reads `current_strength` and the optimal norm (the
institute's capacity norms, default 40) before the write, and `current_strength` again after it.
A write that changes an existing placement or a status locks the student's `student_academics`
rows first, then the sections. The emit after the commit is best effort: a worker that stops
between the two loses the warning.
The trigger counts only `ENROLLED` students. Only when `before < optimal <= after` are
`SECTION.capacity_warning` and `NOTIFICATION.section.capacity_warning` emitted, after the
transaction commits (`section-norms.ts`). Concurrent placements take turns on the lock, so exactly
one of them crosses; placements above the optimal do not repeat it, and it comes again only after
the section drops below and refills.
notification-service (`SectionListener`) sends the in-app and push notification
`SECTION_CAPACITY_WARNING` to the section's active class teacher, else to every active member with
the `academic_coordinator` role; it links to the standard's sections
(`/institute/academics/<standardId>`). Neither is found: nothing is sent and a warning is logged.

## Correcting one student after a rollover

Three actions fix one student without touching anyone else (ROV-322).

- **Change class.** On the student page → Academics, the row of the active year has
  **Change class**. It calls `changeStudentClass(input: { studentAcademicId, standardId,
  sectionId, overrideReason })`: the class must belong to the same academic year as the record
  (`STANDARD_NOT_FOUND`), the section to that class (`SECTION_NOT_FOUND`); the same class and
  section is `VALIDATION_FAILED`; a full section follows the hard maximum rule above (the dialog
  asks for a reason only after `SECTION_CAPACITY_EXCEEDED`). Last year's result follows in
  the same transaction: `PROMOTED` when the new class is higher than last year's (with
  `promoted_to_standard_id` set to the new class), `DETAINED` when it is the same level (target
  cleared), unchanged when lower or when last year's row is `TRANSFERRED`.
  Emits `STUDENT.section_changed` and `STUDENT.promoted`. **Change section** in the list's bulk bar
  (`updateStudentSection`) keeps the class: a section of another class is `SECTION_NOT_FOUND`.
  PostgreSQL holds the same two rules for every writer of `student_academics`: the foreign keys
  `student_academics_standard_id_year_fkey` and `student_academics_section_id_standard_fkey`
  refuse a class of another year and a section of another class
  (`student-academics-agreement.integration.spec.ts`); the service checks give the translated
  errors.
- **Place a student the rollover skipped.** The students list has a **Not placed in this year**
  filter (`listStudents(filter: { notPlacedInYearId })`, not combinable with `academicYearId`).
  It lists students who are still studying here (ENROLLED, PROMOTED, DETAINED, RE_ENROLLED),
  have a year record in an earlier year and none in the selected one; class and section show
  their last placement. Each row has **Enrol in this year**, which calls `enrollStudent`; the
  student page offers the same button when the student has no row in the active year.
  `enrollStudent` refuses a student or year of another institute (`STUDENT_NOT_FOUND`,
  `ACADEMIC_YEAR_NOT_FOUND`), a class outside the year (`STANDARD_NOT_FOUND`) and a section
  outside the class (`SECTION_NOT_FOUND`). A
  teacher's section-limited view finds nobody here, since nobody has a section in that year.
- **Remove from this year.** Next to Change class. `removeStudentFromYear(studentAcademicId,
  reason)` soft-deletes the year record (reason 3 to 500 characters, kept in the audit log as
  the mutation's arguments) and emits `STUDENT.removed_from_year`. It is refused with
  `STUDENT_YEAR_HAS_RECORDS` once the student has, in that year, a live attendance entry, exam
  mark, exam topic assessment, co-scholastic assessment or report card. The student then shows
  under **Not placed in this year** and can be enrolled again; a redelivered
  `ACADEMIC_YEAR.activated` does not place them back, because the rollover skips any row in
  the new year, deleted ones included.
