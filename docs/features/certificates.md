# Certificates & Transfer Certificates

## Overview

The certificates module (Linear issue **ROV-170**) provides the institute-scoped workflow for issuing Transfer Certificates (TCs), duplicate TCs, and other admission-related certificates (bonafide, character, migration, etc.). The primary users are institute principals and office clerks handling student exits and certificate requests from parents. Workflow is state-machine driven (`requested → approved → issued` with `rejected` as a terminal alternate) and every transition is audited. Groups (JsonLogic-based dynamic student cohorts) are scaffolded in the database but the frontend surface is not yet built.

## Routes

| Route | Component | Purpose | CASL ability |
|-------|-----------|---------|--------------|
| `/institute/certificates/tc` | [page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/certificates/tc/page.tsx>) | TC register list with status filters | `read TC` |
| `/institute/certificates/tc/[id]` | [[id]/page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/certificates/tc/[id]/page.tsx>) | TC detail + approve/reject/issue actions | `read TC` |
| `/institute/certificates/other` | [other/page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/certificates/other/page.tsx>) | Other certificates of every type a template serves: list, request, approve or reject, issue and download | `read Certificate` |
| `/institute/certificates/templates` | [templates/page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/certificates/templates/page.tsx>) | The institute's templates, deactivated ones too | `update CertificateTemplate` |
| `/institute/certificates/templates/new` and `/[id]` | [template-form.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/certificates/templates/template-form.tsx>) | Template editor: type, name, text with placeholders, fields to fill, approval chain, live preview with sample values | `create` / `update CertificateTemplate` |

## GraphQL surface

| Operation | Type | Returns | CASL guard |
|-----------|------|---------|------------|
| `listTCs` | Query | `TCConnection` | `read TC` |
| `getTCDetails` | Query | `TC` | `read TC` |
| `requestTC` | Mutation | `TC` | `create TC` |
| `requestDuplicateTC` | Mutation | `TC` | `create TC` |
| `approveTC` | Mutation | `TC` | `update TC` |
| `rejectTC` | Mutation | `TC` | `update TC` |
| `issueTC` | Mutation | `TC` | `update TC` |
| `listCertificates` | Query | `CertificateConnection` | `read Certificate` |
| `getCertificate` | Query | `Certificate` | `read Certificate` |
| `listCertificateTemplates` | Query | `[CertificateTemplateModel]`, active only | `read Certificate` |
| `certificateTemplate` | Query | `CertificateTemplateDetailsModel` (the issue dialog) | `read Certificate` |
| `certificateTemplatesForEditing` / `certificateTemplateForEditing` | Query | every template, deactivated ones too (the editor) | `read CertificateTemplate` |
| `certificateApproverRoles` | Query | active roles that may approve and reject every certificate | `read CertificateTemplate` |
| `previewCertificate` | Query | `CertificatePreviewModel`: escaped HTML, the facts the text uses, the facts the record lacks | `read Certificate` |
| `createCertificateTemplate` | Mutation | `CertificateTemplateDetailsModel` | `create CertificateTemplate` |
| `updateCertificateTemplate` | Mutation | `CertificateTemplateDetailsModel` (refused at a stale `version`) | `update CertificateTemplate` |
| `activateCertificateTemplate` / `deactivateCertificateTemplate` | Mutation | `CertificateTemplateDetailsModel` | `activate` / `deactivate CertificateTemplate` |
| `requestCertificate` | Mutation | `Certificate` | `create Certificate` |
| `approveCertificate` | Mutation | `Certificate` | `approve Certificate`; the caller's role is the open step's role, the caller did not request it, and the session is the caller's own |
| `rejectCertificate` | Mutation | `Certificate` (CANCELLED, with the reason) | `reject Certificate`; the caller's role is the open step's role, in the caller's own session |
| `cancelCertificate` | Mutation | `Certificate` (CANCELLED, with `cancelReason`): DRAFT, PENDING_APPROVAL or APPROVED only | `manage Certificate` |
| `issueCertificate` | Mutation | `Certificate` (only DRAFT or APPROVED) | `manage Certificate` |

Resolvers live under [apps/api-gateway/src/institute/certificate/](<../../apps/api-gateway/src/institute/certificate/>) decorated with `@InstituteScope()`. Status transitions are exposed as named domain mutations — no raw `updateTC(id, { status })`.

## Database schema

- [`tc_register`](<../../libs/database/src/schema/admission/tc-register.ts>) — TC serial number, student FK, reason, status enum, issue date, duplicate flag. Serials are `TC/{academic year label}/NNNN` (for example `TC/2025-26/0001`). The counter restarts each academic year, and the year label keeps serials unique per tenant ([tc-serial.ts](<../../apps/api-gateway/src/institute/certificate/tc-serial.ts>)). The issued PDF is `pdf_file_id`; `verification_token` (unique) is the token in the QR code.
- [`issued_certificates`](<../../libs/database/src/schema/admission/issued-certificates.ts>) — certificate instances with template FK, serial number and `pdf_file_id` (the rendered PDF in the `files` table; there is no URL column). Status follows `CERTIFICATE_STATE_MACHINE`: a template without a chain gives DRAFT, one with a chain PENDING_APPROVAL until its last step approves (APPROVED) or a step rejects (CANCELLED). The PDF and `previewCertificate` print the same paragraphs; the preview escapes every value.
- [`certificate_templates`](<../../libs/database/src/schema/admission/certificate-templates.ts>) — an institute's templates: an `{ en, hi }` name, plain text with `{{placeholder}}` names (paragraphs separated by a blank line), `fields_schema` (`{ fields: [{ key, label, required }] }`, the values the requester types in) and `approval_chain` (`[{ roleId }]`, in order). The text may use only the Roviq fields in `CERTIFICATE_SYSTEM_FIELDS` ([certificate-template.ts](<../../libs/shared/common-types/src/lib/certificate-template.ts>)) and the template's own fields; every approval step names an active role of the institute whose rules approve and reject every certificate (no condition). Only the institute admin holds `CertificateTemplate` by default; an institute can grant it to a custom role. `requestCertificate` refuses a deactivated template with `CERTIFICATE_TEMPLATE_INACTIVE`; certificates already issued from it still render.
- Default templates: institute setup and the demo seed create one per type except the transfer certificate (its own register) and custom ([institute-default-certificate-templates.ts](<../../libs/database/src/institute-default-certificate-templates.ts>)). Every fact in their wording is a Roviq field or a field the requester types in; the institute edits the wording before relying on it.
- A request freezes the template's name, text and fields in `issued_certificates.template_snapshot`, the Roviq facts its text uses (only those) and the typed values in `certificate_data`, and copies the template's chain into `issued_certificates.approvals` with each step's decision. The PDF prints the frozen copy: a template changed later does not change a certificate already requested. A fact the text uses that the student's record lacks (for example no mother on record) refuses the request with `CERTIFICATE_FACT_MISSING`; the issue dialog names it beforehand from the preview.
- [`groups`](<../../libs/database/src/schema/groups/groups.ts>) — dynamic student cohort definitions (API in `apps/api-gateway/src/institute/group/`).
- [`group_rules`](<../../libs/database/src/schema/groups/group-rules.ts>) — JsonLogic rule rows per group.
- [`group_members`](<../../libs/database/src/schema/groups/group-members.ts>) — materialized membership rows.
- [`group_children`](<../../libs/database/src/schema/groups/group-children.ts>) — group composition / nesting.

All tables spread `tenantColumns` and use `tenantPolicies()` for RLS.

## Where the academic values come from

The transfer certificate snapshot (`populateTcData` in [tc-issuance.activities.ts](<../../apps/api-gateway/src/institute/certificate/workflows/tc-issuance.activities.ts>)) and the board exports ([exports/](<../../apps/api-gateway/src/institute/certificate/exports/>)) read the same records, as the institute. A value the institute's data does not decide is never guessed: the certificate prints "As per institute records", an export leaves the cell empty.

| Value | Source |
|-------|--------|
| Subjects of a student | `subjectsTaken` ([class-subjects.ts](<../../apps/api-gateway/src/institute/certificate/repositories/class-subjects.ts>)). No table holds one student's choice. A subject given to single sections counts only there; any other non-elective subject of the class counts for everyone, except in Class 11 and 12, where only a mandatory one does. An elective counts when it is the only one of its group given to the section. The certificate lists the subjects only when every subject of the class is decided |
| CBSE subject codes | The three-digit board codes of those subjects, lowest first, in the registration (7 cells) and the LOC (6 cells). A subject of type `INTERNAL_ASSESSMENT` has none. A student with more codes than cells has all cells empty |
| Last examination with result | The latest examination in `RESULTS_PUBLISHED` the student sat, of type mid-term, half-yearly, final term, annual or board, graded by the rules of [Examinations](examinations.md). No result is stated when a paper has no mark or no grade band covers a percentage |
| Working days and days present | The student's attendance entries in their latest academic year, one per date. `PRESENT` and `LATE` are present. A whole-day session decides its date; otherwise being present in one period does |
| Previous year's status (UDISE+) | The promotion status of the student's record in the institute's preceding academic year: Promoted, Detained or Graduated |
| Mobile and e-mail (CBSE registration) | The student's own, else the father's, the mother's, then another guardian's. A placeholder e-mail is not written |
| Annual income (CBSE registration) | `guardian_profiles.annual_income` of the first of those guardians who has one, in rupees |

Aadhaar is in no export.

## PDFs and public verification (ROV-211)

- PDFs are rendered with Typst inside the api-gateway ([certificate-pdf.service.ts](<../../apps/api-gateway/src/institute/certificate/certificate-pdf.service.ts>)); no browser is involved. The result is stored through the file storage core and returned as a `FileRef`.
- Text in a script with no bundled font is refused with `PDF_UNSUPPORTED_SCRIPT`. Fonts: `apps/api-gateway/src/assets/fonts/README.md`.
- Every TC prints a QR code to `<INSTITUTE_PORTAL_URL>/verify/tc/<token>`. The page ([verify/tc/[token]/page.tsx](<../../apps/web/src/app/[locale]/institute/verify/tc/[token]/page.tsx>)) and the `verifyTC` query ([public-verification/](<../../apps/api-gateway/src/public-verification/>)) are public on purpose.
- Production needs: `docs/deployment.md` → "PDF generation".

## Multi-language names

Student name snapshots and a template's `name` are stored as `i18nText` jsonb. The TC PDF renderer picks the tenant's default locale for the issued copy and falls back through `current → en → first available`. Forms use `<I18nInput>` + `i18nTextSchema`. Searching the TC register by student name uses `search_vector @@ plainto_tsquery('simple', query)` joined onto the student profile row.

A certificate in `listCertificates` and `getCertificate` carries the student's name and admission number (`studentFirstName`, `studentLastName`, `studentAdmissionNumber`), joined from the institute's own profile copy; they are null for a staff certificate or a student the institute can no longer read, and the list then shows "Unknown student".

## Frontend patterns

- DataTable with `stickyFirstColumn` + `skeletonRows={8}` ([IXABI], [IMUXO])
- WindowedPagination with `1–25 of 243` window + page-size selector ([INREX])
- nuqs URL state for status, date range, template type filters ([JSUFS])
- Floating bottom-sticky bulk action bar for bulk approve/reject ([JABGL])
- Optimistic concurrency via `version` field on status transitions
- DD/MM/YYYY date format for issue date, leaving date ([GYATP])
- `<EntityTimeline>` on detail page for the audit tab showing every transition
