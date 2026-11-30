# Consent, privacy notices, concerns and retention

Guardians give and withdraw consent per child and purpose. Every consent record names the privacy
notice the guardian was shown. The institute names whom to contact about personal data, and every
member can raise a concern and read the answer.

## Screens

| Route | Who | What |
|-------|-----|------|
| `/settings/privacy` ([page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/settings/privacy/page.tsx>)) | Every member | Reads the notice in force, in their language (English when there is no Hindi text) |
| | `create PrivacyNotice` | Writes the next version, checks it as guardians will see it, publishes |
| | `read PrivacyNotice` | Version history with the number of consent records per version |
| | Every member | Whom to contact; raises a concern and reads the answers to their own |
| | `update_config Institute` | Sets whom to contact |
| | `update_config Institute` | Retention periods and what was erased so far |
| | `read Grievance`, `update Grievance` | Every concern of the institute (filter by status or overdue); start and answer |
| `/settings/consent` ([page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/settings/consent/page.tsx>)) | Guardians | One card per linked child; turning a purpose on shows the notice first |

Notice text is shown as plain text with its line breaks, never as HTML. The editor can insert
section headings; it ships no legal text.

## Operations

| Operation | Type | Guard |
|-----------|------|-------|
| `activePrivacyNotice` | Query | Any member of the institute |
| `privacyNotices` | Query | `read PrivacyNotice` |
| `publishPrivacyNotice` | Mutation | `create PrivacyNotice` |
| `grantConsent`, `withdrawConsent` | Mutation | `create Consent` (rows: a guardian's linked children) |
| `myConsentStatus`, `consentStatusForStudent` | Query | `read Consent` |
| `privacyContact` | Query | Any member of the institute |
| `updatePrivacyContact` | Mutation | `update_config Institute` |
| `dataRetention`, `dataRetentionPreview` | Query | `update_config Institute` |
| `updateDataRetention` | Mutation | `update_config Institute` |
| `raiseGrievance`, `myGrievances` | Mutation, query | Any member; rows found by the token's membership |
| `grievances`, `grievance` | Query | `read Grievance` |
| `startGrievance`, `resolveGrievance` | Mutation | `update Grievance` |

No default role is granted a `PrivacyNotice` ability by name: `institute_admin` holds both through
`manage all`. `Grievance` is held by `principal` (`manage`) and `institute_admin`.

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

| Row | Due, on the institute's calendar | What it holds afterwards |
|-----|-----|--------------------------|
| Enquiry in `LOST` or `DROPPED` | `closed_at` + the months | Student and parent name `[erased]`, phone `0000000000`; date of birth, e-mail, referrer, previous institute, sibling's admission number, special needs and notes empty |
| Enquiry in any status but `ENROLLED`, with at least one application and all of them ended | The later of the last application's `closed_at` and the enquiry's own last change, + the days; no follow-up date from today on | The same |
| Application in `REJECTED`, `WITHDRAWN` or `EXPIRED` | `closed_at` + the days | `form_data` `{}`, no rejection reason; its documents removed and their files purged |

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
`apps/api-gateway/src/institute/privacy/data-retention.*`.
