# Consent, privacy notices, concerns, erasure and retention

Guardians give and withdraw consent per child and purpose. Every consent record names the privacy
notice the guardian was shown. The institute names whom to contact about personal data, and every
member can raise a concern and read the answer. A family can ask to erase a student's data; the
institute chooses what that erases and decides each request.

## Screens

| Route                                                                                                               | Who                                                       | What                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/settings/privacy` ([page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/settings/privacy/page.tsx>)) | Every member                                              | Reads the notice in force, in their language (English when there is no Hindi text)                                                      |
|                                                                                                                     | `create PrivacyNotice`                                    | Writes the next version, checks it as guardians will see it, publishes                                                                  |
|                                                                                                                     | `read PrivacyNotice`                                      | Version history with the number of consent records per version                                                                          |
|                                                                                                                     | Every member                                              | Whom to contact; raises a concern and reads the answers to their own                                                                    |
|                                                                                                                     | `update_config Institute`                                 | Sets whom to contact                                                                                                                    |
|                                                                                                                     | `update_config Institute`                                 | Retention periods and what was erased so far                                                                                            |
|                                                                                                                     | Guardians (`read DataErasureRequest` for linked children) | Asks to erase a child's data, sees what would be erased, follows the request, takes their own back                                      |
|                                                                                                                     | Staff (`read DataErasureRequest` for every student)       | Every erasure request (filter by status or overdue); records a written one; approves, rejects or runs again with `approve` and `reject` |
|                                                                                                                     | Staff; changed with `update_config Institute`             | What an erasure request erases, the recommended setup, and what is always kept                                                          |
| `/people/students/<id>`                                                                                             | Staff                                                     | A banner with a link when a completed request erased data of the student                                                                |
|                                                                                                                     | `read Grievance`, `update Grievance`                      | Every concern of the institute (filter by status or overdue); start and answer                                                          |
| `/settings/consent` ([page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/settings/consent/page.tsx>)) | Guardians                                                 | One card per linked child; turning a purpose on shows the notice first                                                                  |

Notice text is shown as plain text with its line breaks, never as HTML. The editor can insert
section headings; it ships no legal text.

## Operations

| Operation                                                         | Type            | Guard                                                          |
| ----------------------------------------------------------------- | --------------- | -------------------------------------------------------------- |
| `activePrivacyNotice`                                             | Query           | Any member of the institute                                    |
| `privacyNotices`                                                  | Query           | `read PrivacyNotice`                                           |
| `publishPrivacyNotice`                                            | Mutation        | `create PrivacyNotice`                                         |
| `grantConsent`, `withdrawConsent`                                 | Mutation        | `create Consent` (rows: a guardian's linked children)          |
| `myConsentStatus`, `consentStatusForStudent`                      | Query           | `read Consent`                                                 |
| `privacyContact`                                                  | Query           | Any member of the institute                                    |
| `updatePrivacyContact`                                            | Mutation        | `update_config Institute`                                      |
| `dataRetention`, `dataRetentionPreview`                           | Query           | `update_config Institute`                                      |
| `updateDataRetention`                                             | Mutation        | `update_config Institute`                                      |
| `dataErasureAvailability`                                         | Query           | Any member of the institute                                    |
| `dataErasurePolicy`                                               | Query           | `read DataErasureRequest`                                      |
| `saveDataErasurePolicy`                                           | Mutation        | `update_config Institute`                                      |
| `dataErasurePreview`, `dataErasureRequests`, `dataErasureRequest` | Query           | `read DataErasureRequest` (rows: a guardian's linked children) |
| `requestDataErasure`                                              | Mutation        | `create DataErasureRequest` (rows: the same)                   |
| `withdrawDataErasureRequest`                                      | Mutation        | `withdraw DataErasureRequest` (rows: a guardian's own request) |
| `approveDataErasureRequest`, `retryDataErasureRequest`            | Mutation        | `approve DataErasureRequest`                                   |
| `rejectDataErasureRequest`                                        | Mutation        | `reject DataErasureRequest`                                    |
| `raiseGrievance`, `myGrievances`                                  | Mutation, query | Any member; rows found by the token's membership               |
| `grievances`, `grievance`                                         | Query           | `read Grievance`                                               |
| `startGrievance`, `resolveGrievance`                              | Mutation        | `update Grievance`                                             |

No default role is granted a `PrivacyNotice` ability by name: `institute_admin` holds both through
`manage all`. `Grievance` is held by `principal` (`manage`) and `institute_admin`.
`DataErasureRequest` is held by `institute_admin`, `principal` (`manage`), `admin_clerk` (`create`,
`read`) and `parent` (`create`, `read`, `withdraw`, with conditions). The setup is the admin's.

## Publishing a notice

- One publish makes one version for all its languages. English is required, Hindi is optional; each
  text is 200 to 15,000 characters of plain text (`libs/shared/common-types/src/lib/privacy-notice.ts`).
  The upper limit keeps two texts under the gateway's request size. A bad text answers
  `PRIVACY_NOTICE_INVALID`.
- Publishing retires the active version and stores the next one in one transaction. Publishes of one
  institute wait for each other (advisory lock), and `uq_privacy_notice_active` allows one active
  notice per institute and language.
- A stored notice never changes: the institute role may update only `is_active` and the tracking
  columns of `privacy_notices`, and may not delete.
- A retired notice cannot be made active again: the trigger `privacy_notices_no_reactivation` refuses it
  for every role. To show an old text again, publish it as a new version.
- A new institute starts with no notice, and its guardians cannot give consent until it publishes
  one.
- Version 0 (English, never active, no publish time) stands for consent recorded before notices
  could be published. The first published version is 1.

## Consent records

- `consent_records` is append-only and `privacy_notice_id` is required.
- **Giving**: the client sends the id of the text it showed (`privacyNoticeId`). The record is
  written by one statement that also checks the notice is active: a grant that starts after a publish
  committed is refused for the retired notice. A grant already running when the publish commits may
  still store it, which is the notice the guardian was shown. No active notice in the institute: `PRIVACY_NOTICE_NOT_PUBLISHED`.
  Any other id (an old version, another institute's, unknown): `PRIVACY_NOTICE_OUTDATED`. Nothing is
  written and no event is sent on a refusal.
- **Withdrawing** keeps the notice of the latest consent for the same guardian, child and purpose,
  whatever has been published since. A deleted notice is passed over for that of an earlier consent;
  with none it names the active notice, English first, or else the newest one. It is refused only in
  an institute with no notice at all (`PRIVACY_NOTICE_NOT_PUBLISHED`).
- Events: `CONSENT.given`, `CONSENT.withdrawn`. Publishing a notice sends none.

## Whom to contact

`institute_configs.grievance_contact` holds a name and an e-mail, a phone number or both
(`grievanceContactSchema` in `libs/shared/common-types/src/lib/grievance.ts`); anything else answers
`PRIVACY_CONTACT_INVALID`. It is shown to every member and changes nobody's access.

## Concerns (`grievances`)

- A member raises a concern with a category (`ACCESS`, `CORRECTION`, `ERASURE`, `CONSENT`, `OTHER`),
  20 to 2,000 characters of plain text (counted in code points, as the database does) and, if they
  want, a student: the caller's linked child or the caller's own student profile. Any other student
  answers `STUDENT_NOT_FOUND`. A category starts nothing by itself.
- No grievance operation is open to an impersonation session, reading included
  (`IMPERSONATION_OWN_ACCOUNT`); the page shows a note instead.
- `myGrievances` lists the newest 100. When a guardian is no longer linked to the child a concern is
  about, it returns no student and `studentNoLongerLinked: true`; the student's own list and the staff
  list keep the name.
- The text and the answer are not copied to the audit log.
- The number is `GRV-000001` (sequence `grv_no`). The answer is due 90 days after it is raised
  (`GRIEVANCE_RESPONSE_DAYS`); past that and unanswered it is shown as overdue. The due time is shown
  only: nothing reminds anybody.
- A member may have five unanswered concerns (`GRIEVANCE_LIMIT_REACHED`). One member's requests wait
  for each other (advisory lock), so requests at the same time cannot pass the limit.
- `OPEN` → `IN_PROGRESS` → `RESOLVED`, or `OPEN` → `RESOLVED`. The answer is 1 to 2,000 characters and
  final; of two answers at once one is stored and the other gets `INVALID_STATE_TRANSITION`. A bad
  text answers `GRIEVANCE_INVALID`.
- Rules held by the database: what was raised never changes (the institute role may update only the
  status, the answer and the tracking columns, and may not delete), a concern starts `OPEN`, only
  moves forward, and an answered one is frozen (trigger `grievances_guard`, every role).
- Which member a row belongs to is checked by the operations, not by row security.
- No event and no notification: the member reads the answer on the page.

## Erasure requests

A request is for one student and is decided by a person; nothing is erased without an approval.

- **Asking**: a guardian asks for a linked child (`PORTAL`); staff record a written request
  (`WRITTEN`) and may name the guardian it came from, who must be linked and have access. One request per student that is not
  finished (`ERASURE_REQUEST_ALREADY_OPEN`). It is due in 90 days (`ERASURE_RESPONSE_DAYS`); the due
  date does nothing by itself.
- **Reading**: a guardian sees the requests about linked children, without the names of staff and
  without another guardian's note. Another family's or institute's request answers
  `ERASURE_REQUEST_NOT_FOUND`.
- **Taking back**: only whoever asked, by the same membership, whatever the role (`FORBIDDEN` to
  staff who can read it).
- **Deciding**: reject with a reason the family reads, or approve. Nobody approves a request they
  have a part in: the person who asked or recorded it, the guardian it names, a guardian who is or
  was linked to the student, or the student (a former one in a staff role), by any of their
  memberships, ended ones too (`ERASURE_OWN_REQUEST`; `isOwnRequest` on the request). They may
  reject it. Staff see when the guardian who asked lost access since
  (`requesterStillLinked`); it is a warning, not a refusal. Asking, taking back, deciding, running again and the setup are refused in an
  impersonation session.
- **Statuses**: `PENDING` → `APPROVED`, `REJECTED` or `WITHDRAWN`; `APPROVED` → `IN_PROGRESS` →
  `COMPLETED` or `FAILED`. `retryDataErasureRequest` runs a `FAILED` request, an `APPROVED` one whose
  run did not start, and an `IN_PROGRESS` one whose run ended without a result; a run that is going is
  left alone (`run: ALREADY_RUNNING`). The trigger `data_erasure_requests_guard` holds this for every role.

### What is erased

`libs/shared/common-types/src/lib/privacy/erasure-catalog.ts` is the one list, read by the setup, the
preview, the approval and the run. A spec fails when a table that points at a person is in no row of
it, or a column of the three profile tables is undecided (`erasure-coverage.spec.ts`), and a row without its eraser does not compile (`erasers.ts`).

| Row                         | Where                                                                                                                                              | Recommended: enrolled | Recommended: left |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ----------------- |
| `PHOTO`                     | The institute's photo, photo documents of the student and of the application                                                                       | yes                   | yes               |
| `AADHAAR_CARD_SCAN`         | Aadhaar card documents of the student and of the application                                                                                       | yes                   | yes               |
| `OPTIONAL_IDENTITY_NUMBERS` | Aadhaar, PAN, passport, voter ID, family IDs, removed rows too                                                                                     | yes                   | yes               |
| `MEDICAL_NOTES`             | `student_profiles.medical_info`                                                                                                                    | yes                   | yes               |
| `BLOOD_GROUP_MOTHER_TONGUE` | `tenant_user_profiles`                                                                                                                             | yes                   | yes               |
| `OTHER_DOCUMENTS`           | Other uploaded documents of the student and of the application, not the birth certificate and the incoming transfer certificate                    | no                    | yes               |
| `ADDRESSES`                 | `user_addresses`                                                                                                                                   | no                    | yes               |
| `LEAVE_REASONS`             | `leaves.reason` becomes `[erased]`; attachments                                                                                                    | no                    | yes               |
| `NOTIFICATIONS`             | Text of in-app notifications becomes `[erased]`; the delivery log stays                                                                            | no                    | yes               |
| `ENQUIRY_AND_APPLICATION`   | Personal columns of the enquiry, `form_data` and rejection reason of the application that led to admission; its documents follow the document rows | no                    | yes               |
| `GUARDIAN_DETAILS`          | Occupation, organisation, designation, income, education of the guardian the request came from                                                     | no                    | yes               |

- **The institute chooses**, per row, "while enrolled" and "after leaving"
  (`institute_configs.erasure_policy`). A row erased while enrolled is also erased after leaving. `NULL`
  is "not set up": the form opens with the recommended setup, and no request can be approved until
  the admin saves one (`ERASURE_POLICY_NOT_SET`). A save against another stored version answers
  `CONCURRENT_MODIFICATION`. A stored setup that lacks a row of the catalog keeps its version, and
  the row counts as not ticked.
- **Numbers are for who decides.** A reader gets what is erased and kept, a reason other than `SETUP`
  and the file counts only when they may decide about the request: they may approve every request, in
  a session of their own, and have no part in this one. Everyone else, and the audit log, gets the
  rows without a number and no reason but `SETUP` (`withoutNumbers`): the same whatever the person's
  other records hold and whoever asked. On the screen such a reader sees which rows the setup erases
  and which it keeps, and that some of it may stay.
- **The preview** (`dataErasurePreview`) uses the erasers' own conditions, counted in the institute's
  transaction, so it names what the report will name. It gives numbers only while the request of the
  student is pending here.
- **The student's state** is `LEFT` for `GRADUATED`, `TRANSFERRED_OUT`, `DROPPED_OUT`, `WITHDRAWN`,
  `EXPELLED` and `PASSOUT`, else `ENROLLED`.
- **Fixed at approval**: `student_state`, `policy_version` and `erase_items` are stored in the
  transaction that approves, with the setup and the student's row locked. A later change of either
  changes nothing. The approval carries the policy version and the state the preview showed
  (`expectedPolicyVersion`, `expectedStudentState`); another one under the locks answers
  `CONCURRENT_MODIFICATION`. A setup that erases nothing for this state: `ERASURE_NOTHING_TO_ERASE`.

### What is always kept

Not a choice, and kept under the real name (`ERASURE_KEPT_KEYS`): the admission register (name,
gender, date of birth, admission and leaving details, parents' names), the birth certificate and the
incoming transfer certificate (of the application too: admission copies no document), class history, attendance, marks and report cards, issued
certificates, board and education numbers, consent records, concerns and requests, the activity,
sign-in and delivery logs, and the sign-in account. Copies made earlier are not searched: a replaced
photo waits out its 30 days, an import sheet is removed after 30 days, and an export already made
stays.

A record that also belongs to another record of the same person is kept and reported as `SHARED`:
documents, addresses, the institute's photo, numbers, blood group and mother tongue while they hold
another role here (a former student who works at the institute). The rows are the institute's own:
what another institute holds of the same person is neither erased nor counted. An enquiry that
another open application, or another student, needs is kept the same way. Only the details of the
guardian the request came from are erased: whoever asked in the portal, or the guardian named on a
written request; with none named, nobody's. They stay while another linked child of theirs studies here (`OTHER_CHILD`); other guardians' details always stay
(`OTHER_GUARDIAN`). Only a live membership counts: one that has ended keeps nothing. The run holds
`lockPersonMemberships` while it decides and erases, and every path that gives or restores a
membership takes the same lock first.

### The run

Workflow `eraseStudentData` on task queue `data-erasure`, id from `tenantWorkflowId`, so a request has
one run at a time. Its input is the institute and the request; what is erased is read from the request.

- Each row is erased in its own transactions, as the institute where its role can write, and as
  `roviq_admin` for deletes, bounded by the institute. A row that fails does
  not stop the others; the request then ends `FAILED`.
- The report (counts and keys) and the files a step detached (`pending_file_ids`) are stored with the
  step, so a second run erases nothing twice and forgets no file.
- Files are removed last (`FileSweeper.purge`). A file a record still uses is kept, counted in the
  report (`filesKept`) and leaves the list. A request with a file left cannot be `COMPLETED` (CHECK).
- Storing the result and announcing it are two steps. Announcing emits `DATA_ERASURE.completed` and
  writes an audit entry on the student; it and the step that ends a run as `FAILED` are tried without
  limit, at most 5 minutes apart, so an entry can be written twice but not lost. A stopped run emits `DATA_ERASURE.failed`. Events, logs, the audit entry and Temporal's history carry ids, keys
  and counts only. The audit log is not rewritten.

### The switch

Approving and running need `DATA_ERASURE_EXECUTION=enabled` on the server; unset or `disabled`,
`approveDataErasureRequest` and `retryDataErasureRequest` answer `ERASURE_NOT_AVAILABLE`. A run reads
the switch at its start, before every step of every row and before every file. Off at the start, an
approved request stays `APPROVED`; off later, the run erases nothing more and the request ends
`FAILED` (`EXECUTION_OFF`), to be run again once it is on. Everything else works: the setup, the preview,
recording, taking back and rejecting. The worker flag `DATA_ERASURE_WORKER_ENABLED` is separate.

## Retention periods

`institute_configs.data_retention` holds two periods, both off (`null`) until the institute admin
sets them: `closedEnquiryMonths` (6 to 120 calendar months) and `nonAdmittedApplicationDays` (90 to
3,650 days). Anything else answers `DATA_RETENTION_INVALID`, and a CHECK holds the same bounds for
every role. `dataRetentionPreview` counts what is due now, by the job's own rules; the screen shows
it, with both periods, before it saves. `updateDataRetention` carries the periods the form was opened
with: when others are stored by then it answers `CONCURRENT_MODIFICATION` and saves nothing. It is
refused in an impersonation session (`IMPERSONATION_OWN_ACCOUNT`).

The job runs once a day (`privacy-retention-daily`, workflow `applyDataRetention`, one activity per
institute, so one institute's failure does not stop the others). Rows are kept, so counts stay right:

| Row                                                                                       | Due, on the institute's calendar                                                                                               | What it holds afterwards                                                                                                                                               |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enquiry in `LOST` or `DROPPED`                                                            | `closed_at` + the months                                                                                                       | Student and parent name `[erased]`, phone `0000000000`; date of birth, e-mail, referrer, previous institute, sibling's admission number, special needs and notes empty |
| Enquiry in any status but `ENROLLED`, with at least one application and all of them ended | The later of the last application's `closed_at` and the enquiry's own last change, + the days; no follow-up date from today on | The same                                                                                                                                                               |
| Application in `REJECTED`, `WITHDRAWN` or `EXPIRED`                                       | `closed_at` + the days                                                                                                         | `form_data` `{}`, no rejection reason; its documents removed and their files purged                                                                                    |

- The second row exists because a conversion copies the enquiry into the application and leaves the
  enquiry in an open status. Its status is not changed.
- The statuses, the class, the year, the source, the gender, the relation, the previous board, the
  sibling flag and the scores stay.
- Never touched: an application in any other status or linked to a student, an enquiry with an
  application that is open or linked to a student, any other enquiry that is not lost or dropped, and
  a file another record still uses. Rows in the trash are erased like any other.
- `closed_at` is written by a trigger (`stamp_closed_at`): the moment the row entered a closed status,
  empty in every other one. No role changes it on a stored row; a row inserted already closed (an
  import of old records) may bring its own moment, never a future one. Rows closed before the column
  existed carry the time of their last change.
- Each batch holds 100 rows, and an attempt runs at most 5 batches per kind and institute, plus 500
  files; what is left waits. A failed attempt is tried up to three times. A batch locks the setting
  first: a save waits for the batch that is running, and no batch after it uses the old periods. The
  write repeats the conditions, so a row that stopped being due is left.
- A kind that fails does not stop the other kinds of the institute; the attempt then fails. A file
  that cannot be removed does not stop the next one, and is tried again by a later run while a period
  is set. With both periods off, the ordinary file sweep removes what is left.
- What was typed into an erased row later is erased by the next run, unless a follow-up date from
  today on is set on an enquiry that is erased because of its applications.
- An erased enquiry is shown as "Details erased". It cannot be converted or moved to a status other
  than `LOST` or `DROPPED` (`ENQUIRY_ERASED`).
- Logs carry counts and the institute's id. The audit log is not rewritten: entries about earlier
  changes of the row stay, also after a year, when their monthly partition is detached and not
  dropped ([Audit logging](audit-logging.md#partition-management-temporal)).

Code: `apps/api-gateway/src/institute/data-erasure/`, setting in
`apps/api-gateway/src/institute/privacy/data-retention.*`. What an erasure request erased is not counted
as erased by a period.
