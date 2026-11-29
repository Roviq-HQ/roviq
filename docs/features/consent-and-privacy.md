# Consent and privacy notices

Guardians give and withdraw consent per child and purpose. Every consent record names the privacy
notice the guardian was shown.

## Screens

| Route | Who | What |
|-------|-----|------|
| `/settings/privacy` ([page.tsx](<../../apps/web/src/app/[locale]/institute/(dashboard)/settings/privacy/page.tsx>)) | Every member | Reads the notice in force, in their language (English when there is no Hindi text) |
| | `create PrivacyNotice` | Writes the next version, checks it as guardians will see it, publishes |
| | `read PrivacyNotice` | Version history with the number of consent records per version |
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

No default role is granted a `PrivacyNotice` ability by name: `institute_admin` holds both through
`manage all`.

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
- A new institute starts with no notice, and its guardians cannot give consent until it publishes
  one.
- Version 0 (English, never active, no publish time) stands for consent recorded before notices
  could be published. The first published version is 1.

## Consent records

- `consent_records` is append-only and `privacy_notice_id` is required.
- **Giving**: the client sends the id of the text it showed (`privacyNoticeId`). The record is
  written by one statement that selects the notice while it is active, so a publish cannot come
  between the check and the write. No active notice in the institute: `PRIVACY_NOTICE_NOT_PUBLISHED`.
  Any other id (an old version, another institute's, unknown): `PRIVACY_NOTICE_OUTDATED`. Nothing is
  written and no event is sent on a refusal.
- **Withdrawing** keeps the notice of the latest consent for the same guardian, child and purpose,
  whatever has been published since. With no earlier consent it names the active English notice. It
  is refused only in an institute with neither.
- Events: `CONSENT.given`, `CONSENT.withdrawn`. Publishing a notice sends none.
