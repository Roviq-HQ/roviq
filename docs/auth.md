# Authentication & Authorization

## Data Model

- **User** — platform-level (no RLS), globally unique username/email. No tenantId/roleId.
- **Membership** — three types, each linking User to a scope:
  - `platform_memberships` — User↔Platform role (1:1 per user). `roviq_admin` only: `roviq_app` and `roviq_reseller` hold no table privilege and no policy.
  - `reseller_memberships` — User↔Reseller with role. `roviq_reseller` reads and writes its own reseller's rows, `roviq_admin` all; `roviq_app` holds no table privilege.
  - `memberships` — User↔Institute with role. Tenant-scoped (RLS). Holds per-member `abilities` overrides. `roviq_reseller` reads the rows of its own institutes and cannot write. A platform role never lives here: migration `rov-88-platform-membership-backfill` moves any such row into `platform_memberships`.
- **AuthProvider** — platform-level, tracks auth methods per user (password, passkey, OAuth — future).
- **RefreshToken** — stores `membership_scope` ('platform'|'reseller'|'institute') + `membership_id` (polymorphic, references the scope's membership table).

## Error Codes

Auth failures carry a machine-readable `extensions.code` (see `docs/architecture.md` → "Error Handling"). The frontend never shows the server message; it maps the code to `auth.errors.<CODE>` in `apps/web/messages/{en,hi}/auth.json`.

| Code                            | HTTP | Raised when                                                                                                                                                                     |
| ------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNAUTHENTICATED`               | 401  | Access token missing, malformed or expired — the client refreshes and retries                                                                                                   |
| `INVALID_CREDENTIALS`           | 401  | Wrong Campilot ID or password, unknown or inactive user, or a correct password with no usable membership in this portal (same response, so it does not confirm the credentials) |
| `ACCOUNT_LOCKED`                | 401  | Too many failed logins for the Campilot ID                                                                                                                                      |
| `SIGN_IN_CODE_INVALID`          | 422  | The sign-in code is wrong, expired, already used, or was guessed five times                                                                                                     |
| `SIGN_IN_CODE_TOO_SOON`         | 429  | A sign-in code was asked for this number less than 30 seconds ago                                                                                                               |
| `SIGN_IN_CODE_LIMIT_REACHED`    | 429  | Five sign-in codes were asked for this number today                                                                                                                             |
| `SIGN_IN_CODE_REQUIRED`         | 403  | `setPassword` was called from a session that a sign-in code did not just open                                                                                                   |
| `SIGN_IN_CODE_NO_NUMBER`        | 422  | `requestSetPasswordCode` was called for an account with no mobile number that a sign-in code would open it with                                                                 |
| `MOBILE_NUMBER_INVALID`         | 422  | The text given to `requestSignInCode` is not an Indian mobile number                                                                                                            |
| `ACCOUNT_NOT_FOUND`             | 401  | A sign-in code was accepted but the user has no active institute membership                                                                                                     |
| `ACCOUNT_INACTIVE`              | 401  | The user behind a selection/switch token is deleted or not ACTIVE                                                                                                               |
| `SESSION_EXPIRED`               | 401  | Refresh or institute-selection token invalid, expired, revoked or reused                                                                                                        |
| `PASSWORD_CHANGED`              | 401  | Refresh token predates a password change — full re-login, no re-auth dialog                                                                                                     |
| `PASSWORD_CHANGE_REQUIRED`      | 403  | Token carries `mustChangePassword`                                                                                                                                              |
| `CURRENT_PASSWORD_INCORRECT`    | 401  | Wrong password on `changePassword` or when confirming a passkey registration                                                                                                    |
| `PASSWORD_UNCHANGED`            | 400  | New password equals the current one                                                                                                                                             |
| `NO_ACTIVE_MEMBERSHIP`          | 403  | Selected/target membership is missing or not ACTIVE                                                                                                                             |
| `SESSION_NOT_FOUND`             | 403  | Session to revoke does not belong to the user                                                                                                                                   |
| `IMPERSONATION_ENDED`           | 401  | Impersonation session ended, expired or revoked                                                                                                                                 |
| `IMPERSONATION_READ_ONLY`       | 403  | A view-only impersonation session tried to change something                                                                                                                     |
| `IMPERSONATION_OWN_ACCOUNT`     | 403  | An impersonation session called an operation on the account itself (sessions, passkeys, password, email verification, profile, preferences, notifications, devices)             |
| `PASSKEY_CHALLENGE_EXPIRED`     | 400  | WebAuthn challenge expired or already used                                                                                                                                      |
| `PASSKEY_VERIFICATION_FAILED`   | 400  | Passkey registration response rejected                                                                                                                                          |
| `PASSKEY_AUTHENTICATION_FAILED` | 401  | Passkey sign-in rejected: unknown credential, bad signature, inactive user, or no membership on this portal (one code, so it does not say which)                                |
| `PASSKEY_NOT_FOUND`             | 404  | Passkey missing or owned by another user                                                                                                                                        |
| `PASSKEY_LAST_AUTH_METHOD`      | 400  | Removing the passkey would leave no sign-in method                                                                                                                              |

## Auth Flow (Three-Scope Model)

Three separate login mutations, one per portal:

### What the sign-in field accepts

The `username` argument of all three mutations takes a Campilot ID, an email or an Indian mobile number (`parseSignInIdentifier`, `AuthService.verifyCredentials`):

1. **Campilot ID**, compared exactly. It is tried first, because one account's Campilot ID may be another account's email.
2. **Email**, when no Campilot ID matches and the text has an `@`: compared without case, and used only when exactly one live account has it.
3. **Mobile number**, with or without `+91`, `91` or a leading `0`, spaces and hyphens: the live accounts with a live `phone_numbers` row of that number, verified or not. A number may be on several accounts (`People and phone numbers` below), so the password is checked against each active one and sign-in succeeds only when exactly one matches. A number on more than 5 accounts finds none.

Every refusal is `INVALID_CREDENTIALS` or `ACCOUNT_LOCKED`, whatever was typed.

Every attempt runs the same number of password checks whatever the lookup found: one for a Campilot ID or an email, five for a mobile number. The missing ones are run against a hash no account has, so the time an answer takes does not say whether an account exists.

### Admin Portal: `adminLogin(username, password)`

1. Verifies credentials
2. Looks up `platform_memberships` for user
3. No active membership → `INVALID_CREDENTIALS`, identical to a wrong password. A `LOGIN_FAILED` auth event with `failure_reason = NO_PORTAL_ACCESS` and the attempted `portal` records the real cause
4. Issues scope=platform access token (5min TTL) + refresh token

### Reseller Portal: `resellerLogin(username, password)`

1. Verifies credentials
2. Looks up `reseller_memberships` for user
3. Checks reseller is active (`is_active = true`, `status = 'active'`). No membership or an inactive reseller → `INVALID_CREDENTIALS`, as above
4. Issues scope=reseller access token (10min TTL) + refresh token

### Institute Portal: `instituteLogin(username, password)`

1. Verifies credentials
2. Looks up active `memberships` (institute-scoped) for user. None → `INVALID_CREDENTIALS`, as above
3. **Single membership:** issues scope=institute access token (15min TTL) + refresh token
4. **Multiple memberships:** returns `requiresInstituteSelection: true`, a selection token and the membership list
5. The login page shows the list in a dialog; choosing calls `selectInstitute(membershipId)` → issues scoped tokens. The web app keeps the selection token in memory only: a reload or closing the dialog drops it, and the person signs in again

### Institute Portal: a code on WhatsApp

The mobile app's first way in. Three mutations, none of which takes a token (`SignInCodeService`, `sign-in-code.resolver.ts`):

1. `requestSignInCode(mobileNumber)` takes an Indian mobile number, typed any way, and answers `{ requestId, resendAfterSeconds, expiresInSeconds }`. When the number opens at least one account, a 6-digit code goes out in a `NOTIFICATION.auth.security` event (`eventType: 'SIGN_IN_CODE'`), which the notification service delivers on WhatsApp to that number. When the number opens exactly one account and that account's e-mail is verified (`users.email_verified_at`) and not a placeholder, the event also names that address and the same code goes there by e-mail (`signInCodeEmail`): a WhatsApp code reaches only the phone that holds the number, and is lost without a failure report when that phone does not fetch it in time. A number on several accounts gets WhatsApp only, so one account's mailbox never opens another. The answer is the same in every case, and when the number opens nothing a request is stored and no message is sent. The e-mail costs no extra request against the limits below. `requestSetPasswordCode` sends WhatsApp only: its code proves the number.
2. `verifySignInCode(requestId, code)` checks the code. When the number opens one account it answers `login`, the same `InstituteLoginResult` as `instituteLogin` (tokens, or the institute picker). When it opens several it answers `requiresAccountSelection`, a `selectionToken` and the `accounts` (user id, account name, institutes and roles).
3. `selectSignInAccount(selectionToken, userId)` signs in to one listed account. The token is valid for 5 minutes and for one call; an account outside the list answers `SESSION_EXPIRED`, like a token that ran out.

| Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Where                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A number opens an account when the account is active, has an active membership in an active institute, and the live `phone_numbers` row is verified or was not last written by the account itself. Phone rows are written when an account is created (by its creator) and by the person's own code-confirmed change (next row), which saves the number verified, so an unverified number is the one the creator recorded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `SignInCodeRepository.findAccountsByPhone`                                               |
| A person changes their own mobile number on My Profile only with a code. `myPhoneNumber` answers the caller's primary number with `isVerified`. `requestPhoneChangeCode(mobileNumber)` sends a code on WhatsApp to the number typed, never to the old one, and answers its last four digits; nothing is saved yet, so the old number stays and keeps signing in. `confirmPhoneChange(requestId, code)` checks the code and, in one transaction, writes the number on the caller's primary row (a new primary row for a person with none), marks it verified and records the person as `updated_by`. Typing the saved number again while it is unverified runs the same flow and verifies it; the saved number already verified answers `PHONE_NUMBER_ALREADY_VERIFIED`. A number another account holds verified answers `PHONE_NUMBER_VERIFIED_ELSEWHERE` at confirmation and changes nothing (a verified number has one owner). The code, its limits and its errors are those of sign-in codes, counted on the same number; it never signs anyone in, and only the person who asked may confirm it. `updateMyProfile` takes no number. All three are refused in an impersonation session | `SignInCodeService.requestPhoneChange`, `confirmPhoneChange`, `phone-change.resolver.ts` |
| Only the platform role may set `phone_numbers.is_verified` (the person role may only clear it), and any change of a row's number clears it, whoever makes it. The gateway's verified write therefore runs as the platform role, only on the token user's own primary row, and sets the number before the flag in the same transaction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | trigger `phone_numbers_guard_verified`, `SignInCodeRepository.saveOwnVerifiedPhone`      |
| A number on more than 10 accounts opens none: it is an office number, not a person's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `SIGN_IN_CODE_MAX_ACCOUNTS`                                                              |
| The code is valid 10 minutes, allows 5 guesses and signs in once. Redis holds its SHA-256, the number and the accounts under `auth:sign-in-code:<requestId>`; the accounts are read again when the code is checked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `SignInCodeService.verify`                                                               |
| One number gets a new code after 30 seconds and at most 5 a day, counted whether or not it opens an account (`SIGN_IN_CODE_TOO_SOON`, `SIGN_IN_CODE_LIMIT_REACHED`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `auth:sign-in-code-number:<number>:wait` and `:day`                                      |
| Wrong, expired, used and used-up codes answer `SIGN_IN_CODE_INVALID` alike                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `SignInCodeService.verify`                                                               |
| The password lockout and the code do not count against each other                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `LoginLockoutService`                                                                    |
| The first sign-in with a code ends the account's temporary password: the hash is replaced with one nobody knows, `must_change_password` is cleared, the token version rises and every session ends. The person is not asked for a password they never chose, and whoever created the account can no longer sign in with the one they were shown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `AuthService.retireTemporaryPassword`, `UserRepository.retireTemporaryPassword`          |
| The access token a code issued carries `codeSignIn`; a refreshed token does not. With it, `setPassword(newPassword)` sets a password without the current one and ends every session, like `changePassword`. Any other session answers `SIGN_IN_CODE_REQUIRED`. This is how a person who only ever used codes, or who forgot the password, gets one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `AuthService.setPassword`                                                                |
| A session older than that proves itself again: `requestSetPasswordCode` sends a code to the caller's own number (the first of the account's numbers that a sign-in code would open it with; `SIGN_IN_CODE_NO_NUMBER` when there is none) and answers with the number's last four digits; `setPasswordWithCode(requestId, code, newPassword)` then sets the password and ends every session. Such a code never signs anyone in, a sign-in code never sets a password, and the code is spent only by a password that passes the rules. The limits are those of sign-in codes, counted on the same number                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `SignInCodeService.requestForPassword`, `setPasswordWithCode`                            |

**Development and test stacks.** `SIGN_IN_TEST_CODE` (six digits) makes the code of every request that value and lifts the daily limit, so a test or an agent can sign in with a seeded number (`docs/testing.md` → "Signing in with a code"). It is a master key: the gateway refuses to start with it unless `NODE_ENV` is `development` or `test`, and `signInTestCodeFrom` ignores it otherwise. The production and staging images run with `NODE_ENV=production`.

The platform and reseller portals have no code sign-in. The auth events of this path carry `auth_method = whatsapp_code`.

### Every portal: a passkey

`generatePasskeyAuthOptions` returns a challenge; `verifyPasskeyAuth(input: { challengeId, credential, portal })` checks the signed answer and signs the person in to the portal named by `portal` (`AuthScope`: `platform`, `reseller`, `institute`). The web app sends the scope of its host (`providers.tsx`).

1. The credential id is looked up in `auth_providers`; the signature, challenge, origin (`ALLOWED_ORIGINS`) and RP ID (`WEBAUTHN_RP_ID`) are verified.
2. The origin in the signed client data names the portal, by the web app's host rule (`scopeOfHost` in `@roviq/common-types`, settings `ADMIN_PORTAL_HOSTS` and `RESELLER_PORTAL_HOSTS`, `docs/deployment.md` → "Hosts"). It must be the `portal` asked for; otherwise the answer is that of an unknown passkey. Only then are the counter and `lastUsedAt` stored.
3. The account must be `ACTIVE` and hold a usable membership on that portal, checked as for a password: an active platform membership (`platformLoginByUserId`), an active reseller membership of an active reseller (`resellerLoginByUserId`), or an active institute membership (`instituteLoginByUserId`, with the institute choice when there are several and `INSTITUTE_NOT_ACTIVE` when every institute is unusable).
4. Any other refusal is `PASSKEY_AUTHENTICATION_FAILED`, the answer for an unknown passkey, so the answer does not say whether the passkey belongs to an account elsewhere. The `LOGIN_FAILED` event names the real reason (`PASSKEY_UNKNOWN`, `PASSKEY_VERIFICATION_FAILED`, `ACCOUNT_INACTIVE`, `NO_PORTAL_ACCESS`) and the portal.

A passkey belongs to the account, not to a portal: one registered on any portal's Account page signs in to every portal where the account has a membership. Registration is bound the same way: `verifyPasskeyRegistration` refuses with `PASSKEY_VERIFICATION_FAILED`, and stores nothing, when the ceremony's origin is not a page of the signed-in session's portal.

**RP ID.** A browser offers every passkey saved for the RP ID and its parent domains. Two deployments that share an RP ID (production and a staging copy under the same domain) offer each other's passkeys, and the other one's always fails here as unknown. Give each deployment the narrowest RP ID that covers its own portal hosts. Changing the RP ID of a running deployment makes every passkey registered under the old one unusable: its owners sign in with a password and register again.

### Institute Switching

- `myMemberships` — institute scope, refused during impersonation. Lists the caller's active memberships in active institutes, the current one included, in the order sign-in lists them: what `switchInstitute` accepts. `me.membershipId` names the current one.
- `switchInstitute(membershipId, currentRefreshToken)` — institute scope only, refused during impersonation. `currentRefreshToken` must be a live refresh token of the caller; that one row is revoked (reason `USER_INITIATED`) and new tokens are issued. No re-auth. Every check runs before the revoke, so a rejected switch leaves the session usable.

## JWT Structure

All tokens are `type: 'access'` — no more separate 'platform' type.

- **Access token:** `{ sub, scope, tenantId?, resellerId?, membershipId, roleId, mustChangePassword?, type: 'access' }`
  - TTL: platform 5m, reseller 10m, institute 15m
  - `mustChangePassword: true` is set when the user's `users.must_change_password` column is true (see [First-Login Password Change](#first-login-password-change-rov-96)).
- **Impersonation token:** same as access + `{ isImpersonated, impersonatorId, impersonationSessionId }`, and `impersonationReadOnly: true` on a view-only session (see Impersonation)
  - TTL: 15m, non-renewable (no refresh token created)
- **Refresh token:** `{ sub, tokenId, membershipId, type: 'refresh' }` — 7d TTL

### Token Refresh

- Refresh token rotation: each use invalidates the old token and issues a new pair (reason `ROTATION`)
- Each refresh re-reads the user and the membership named in the token (`membershipId` claim). An inactive user gets `ACCOUNT_INACTIVE`; a missing, inactive or soft-deleted membership, a deleted institute or a suspended reseller gets `SESSION_EXPIRED`. A refresh never moves a session to a different membership. The old token is rotated only after these checks pass, so a rejected refresh does not arm reuse detection.
- Reason-aware revocation: `refresh_tokens.revoked_reason` records why a row was revoked. Every revocation path tags itself so the reuse-detection cascade can tell a rotation-replay attack from a late client retry. Values:
  - `ROTATION` — normal rotate-then-reuse signal. Replay triggers the cascade.
  - `USER_INITIATED` — `logout`, `revokeSession`, `revokeAllOtherSessions`, scope switch (`switchInstitute`).
  - `PASSWORD_CHANGE` — emitted by `changePassword` when it nukes every outstanding session.
  - `ADMIN_REVOKED` — admin-driven revocation from the admin UI.
  - A revoked row always has a reason (`chk_refresh_token_revoked_reason`). The code still treats a missing or unknown reason like `ROTATION`, so it cascades.
- Reuse detection: if a revoked token is presented, the cascade (revoke every refresh token for the user) fires ONLY when `revoked_reason` is `ROTATION` (or missing). All other reasons raise `UnauthorizedException('Refresh token revoked')` and leave sibling sessions alive — replaying a logged-out/password-changed/admin-revoked token must not log the user out of every live device.
- Password change invalidation: `password_changed_at > token.created_at` → reject + revoke (reason `PASSWORD_CHANGE`).
- Scope-aware re-issue: checks the correct membership table based on stored `membership_scope`.

`RefreshTokenRevokeReason` is exported from `apps/api-gateway/src/auth/repositories/refresh-token.repository.ts` — every `revoke`/`revokeAllForUser`/`revokeAllOtherForUser` call must pass one of the four values.

## Scope Guards

Class-level decorators from `@roviq/auth-backend`:

- `@PlatformScope()` — rejects if `user.scope !== 'platform'`
- `@ResellerScope()` — rejects if `user.scope !== 'reseller'`
- `@InstituteScope()` — rejects if `user.scope !== 'institute'`

Applied at resolver class level. Combines `GqlAuthGuard` (JWT validation) + scope check.

### A scope guard is not tenant isolation (ROV-290)

A scope guard only proves the token's scope. Which rows the caller may touch is decided by the DB wrapper: `withTenant` and `withReseller` run under RLS, `withAdmin` bypasses it. An institute- or reseller-scope resolver must therefore never pass a caller-supplied id to a query that runs as admin.

- Institute lifecycle (create, activate, suspend, delete, restore) and institute-group management live in `admin/` resolvers; resellers get their own `reseller*` operations, limited to institutes and groups they own.
- Institute scope reads and edits only its own institute (`myInstitute`, `updateInstituteInfo(input)`, `myInstituteGroup`).
- `institute_admin` holds `manage all` minus institute-group management and platform-level `Institute` actions.
- `pnpm check:admin-context-reach` resolves calls from every resolver outside `admin/` and lists each reachable function that opens the admin context, with the reason it cannot be aimed at another tenant. A new one fails CI until it is listed. It follows a `@roviq/*` import the way Node does (the importing package's `node_modules` link, then the library's `exports`) and fails on one that resolves to nothing, so an unlisted library cannot hide the code behind it. The reasons are reviewed claims, not proofs: the proof for an operation is a test that sends another tenant's id and asserts refusal.
- `apps/api-gateway/src/__tests__/foreign-id-coverage.spec.ts` keeps that proof complete (ROV-293). It reads the generated schema, takes every Query and Mutation outside `admin/` that has an `ID` argument or an input object with an `ID` field, and fails when one is missing from the registry `foreign-id-coverage.ts` beside it. An entry is the spec that holds the test (the file must exist and name the operation) or an exemption with its reason. Every operation has one, so a new operation that takes an id fails the check until its test is written.
- The test sends a real id of a second institute (for reseller scope: of another reseller, and of an institute the platform owns), asserts the refusal code, and for a mutation reads the foreign row back unchanged and checks that nothing was written in the caller's institute. A filter query answers a foreign id with an empty result and no error, so that it does not confirm the id exists; its test pins the exact rows returned.
- **Another institute's id answers exactly like an id of no row.** Every listed spec sends its requests through `foreignIdRequests()` (`apps/api-gateway/src/__tests__/foreign-id-requests.ts`), built once with the ids the caller must not see. A request that carries one of them is sent a second time with a fresh UUIDv7 in its place, and the test fails unless the two answers have the same error code, message, path and data, and unless a refused request emitted no event (`requestSameAsMissing` in `@roviq/testing/integration`). When the spec file ends, every operation the registry points at that file must have been compared, or be named in the helper's `notCompared` with a reason. The coverage spec fails for a listed spec that does not use the helper.

### Own-account operations run as the person

An operation on the caller's own account runs under `withUser(db, user, access, fn)` in every scope. The wrapper switches to `roviq_user` and sets `app.current_user_id` from the verified token, so PostgreSQL returns and changes only that person's rows, whatever id the query names.

| Table               | `roviq_user` may                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `users`             | read the own row; update language, form help mode, password fields and e-mail verification |
| `user_profiles`     | read the own row; update nationality, religion and mother tongue                           |
| `phone_numbers`     | read own numbers; add one; change the number of one                                        |
| `auth_providers`    | read, add and soft-delete own passkeys                                                     |
| `refresh_tokens`    | read own sessions; revoke them                                                             |
| `group_memberships` | read own rows                                                                              |
| `notifications`     | read own platform-scope rows; mark read and archive                                        |

- The role holds nothing else: no membership, institute, role or student table. A new own-account query that needs more gets a grant and a policy in a migration, and a line in `signed-in-user-rls.integration.spec.ts`.
- A repository method that runs this way takes the `SignedInUser` as its first parameter, and the resolver passes `@CurrentUser()` through the service. There is no synthetic context for it.
- Sign-in, token refresh and institute switch still read the account as the platform role (`UserRepository.findById`): no one is signed in yet, or the method serves both flows.
- The profile picture and device tokens are not moved: the first also writes `files`, the second must retire a token that another person registered on the same device.

#### During an impersonation session

An account's sessions, devices, passkeys, password, email verification, profile and preferences belong to the person. An impersonation session, view-only or not, is refused all of them with `IMPERSONATION_OWN_ACCOUNT`. One rule decides it, `assertOwnSession(user)` in `@roviq/common-types`, and it is applied in two places:

- **`withUser` applies it to every call.** The third argument states what an impersonation session may do there:

| `access`                  | For the person         | For an impersonation session                                |
| ------------------------- | ---------------------- | ----------------------------------------------------------- |
| `'PERSON_ONLY'`           | runs                   | refused before any statement                                |
| `'IMPERSONATOR_MAY_READ'` | runs, reads and writes | runs in a read-only transaction: PostgreSQL refuses a write |

- **An operation that does anything before it reaches `withUser`** (a Redis counter, a challenge, a lookup under the platform role) calls `assertOwnSession(user)` first: `logout`, `revokeAllOtherSessions`, `changePassword`, `verifyPasskeyRegistration`, the email verification mutations, and the notification and device-token writes, which run under the institute and reseller roles.

The call sites that let an impersonation session read are listed with their reasons in `apps/api-gateway/src/__tests__/own-account-access.ts`: the `me` query (sign-in name and email only), the saved language, the person's profile page, their groups, and a platform person's inbox. `own-account-access.spec.ts` fails when a call site passes its access in a variable, or lets an impersonator read without an entry. `myFormHelpMode` answers the default without reading the account.

In the institute portal the account and sessions pages show a notice in place of the owner-only sections during an impersonation session (`OwnAccountNotice`), and the email card shows it when the server answers with the code.

### An institute's own row runs as the institute (ROV-383)

The institute portal reads and edits its own institute through `OwnInstituteRepository` (`institute/management/repositories/`), under `withTenant`. No method takes an institute id: the institute is the one in the request context.

- PostgreSQL holds the rule. The policy `institutes_app_update` limits the institute role to its own row, and a column grant limits it to the profile and locale columns. `institute-own-row-update-rls.integration.spec.ts` attempts every other column as the role.
- `InstituteRepository` keeps the platform's and the reseller's queries. Platform operations are reached from `admin/` only.
- The branding, configuration, identifiers and affiliations of an institute are read by `InstituteDetailsRepository` as the caller's own role (`withTenant`, `withReseller`, or `withAdmin` for a platform caller), so row security decides whether the institute is the caller's.

## Protected Routes

- Backend: `@InstituteScope()` / `@PlatformScope()` / `@ResellerScope()` on resolver classes
- Frontend: `<ProtectedRoute>` component redirects to `/login` with return URL

## WebSocket Authentication (ws-ticket, ROV-95)

graphql-ws connections never carry the JWT. The client exchanges its access token for a short-lived ticket and sends only the ticket in `connectionParams`.

1. `GET /api/auth/ws-ticket` with `Authorization: Bearer <access token>` returns `{ ticket }` (a UUID). `issueWsTicket` stores the full `AuthUser` in Redis under `ws-ticket:<uuid>` for 30 seconds.
2. The client opens the socket with `connectionParams: { ticket }`. `onConnect` in `app.module.ts` calls `consumeWsTicket`, which reads and deletes the key in one `GETDEL`, so a ticket works once even when two sockets race on it.
3. The user is put on `ctx.extra.user` and copied to `req.user` by the GraphQL `context()` wrapper, so `@CurrentUser()`, scope guards and CASL work as on HTTP.

A missing, malformed, unknown, expired or reused ticket closes the socket with code 4403. The stored user is validated on the way in and out (`ws-ticket.store.ts`) and keeps `isImpersonated`, `impersonationSessionId` and `mustChangePassword`, which `ImpersonationSessionGuard` and `MustChangePasswordGuard` read on the subscription path. On every connect and reconnect the frontend fetches a new ticket (`libs/frontend/graphql/src/lib/ws-ticket.ts`):

- A 401 refreshes the access token once and asks again. If the server refuses the refresh (`isRefreshRefused`: `SESSION_EXPIRED`, `UNAUTHENTICATED` and the like) or refuses the new token too, the session has ended: the client stops retrying (`connectionParams` throws `LiveSessionEndedError`, which the client's `shouldRetry` refuses), live subscriptions are held rather than failed, and the next sign-in restarts them (`RefetchAfterReLogin` calls `resume()`).
- In an impersonation tab a 401 ends the impersonation; there is no refresh token to try.
- A network error, another status, or a refresh that could not be made (network, server error) keeps the socket retrying with backoff.

The web app never sends a refresh token twice. In a tab, everything that asks for a refresh (the timer, an HTTP request refused as `UNAUTHENTICATED`, the ticket) shares one request per refresh token (`AuthProvider`). The refresh token is shared by the tabs of a portal through `localStorage`, while each tab keeps its own access token, so tabs take turns under a browser lock (`navigator.locks`, where the browser has it) and each reads the refresh token again once it holds the lock. A replayed rotated token would make the server revoke every session of the user.

## Session Management

- `logout(currentRefreshToken)` — ends only the session of that refresh token (reason `USER_INITIATED`); other devices stay signed in. Succeeds if the session is already gone, rejects a token of another user with `SESSION_EXPIRED`, and is refused during impersonation. The access token stays valid until it expires.
- `mySessions` query — returns active refresh tokens with device_info, ip, last_used_at. `device_info` is what the client sent in the `x-roviq-device` request header when the token was issued (sign-in, institute selection or switch, refresh): trimmed, control characters removed, at most 120 characters, and empty for a client that sends none. It is shown only to the account's owner.
- `revokeSession(sessionId)` — revoke a specific session (reason `USER_INITIATED`)
- `revokeAllOtherSessions` — revoke every refresh token for the user EXCEPT the caller's current one (reason `USER_INITIATED`). The caller keeps working on the same token; crucially, the `USER_INITIATED` reason means a stale client replaying one of the killed tokens will hit `Refresh token revoked` without triggering the rotation-reuse cascade (see [Token Refresh](#token-refresh)), so the caller's keep-alive session is not collaterally killed.
- `changePassword` — in addition to clearing the password, revokes every refresh token for the user with reason `PASSWORD_CHANGE`. Cascading is deliberately suppressed for the same reason: a late client retry after a password change should just fail, not replay-attack-cascade.

## Reseller suspension and deletion (ROV-97)

Platform admins suspend, unsuspend and delete resellers through `adminSuspendReseller`, `adminUnsuspendReseller` and `adminDeleteReseller` (`apps/api-gateway/src/admin/reseller/`). The built-in reseller (`is_system`) refuses all three with `SYSTEM_RESELLER_PROTECTED`. The `resellers_protect_system` trigger refuses the same changes in the database, for every role including the superuser.

**Suspension** cuts off the reseller's staff at once:

- The database does the revocation. The `resellers_revoke_sessions` trigger runs when a reseller leaves `ACTIVE`, whatever code changed it. It revokes every reseller-scope refresh token of the reseller's memberships with reason `ADMIN_REVOKED`, and ends the impersonation sessions its staff opened as reseller with reason `revoked`. Tokens are matched by membership, so the same person's institute sessions are untouched. The reason is required (`chk_refresh_token_revoked_reason`): a revoked token without one would be treated as token theft and revoke every other session of the user.
- Access tokens already issued are rejected by `ResellerAccessGuard`, a global guard that checks the reseller's status on every reseller-scope request and answers `UNAUTHENTICATED`. The database cannot see an access token, so this check stays in the application. The guard caches the answer in Redis for 60 seconds; suspension writes a `blocked` marker that the guard checks first, so there is no wait for the cache to expire.
- The service drops the Redis caches of the ended impersonation sessions, so `ImpersonationSessionGuard` rejects their tokens on the next request (`IMPERSONATION_ENDED`).
- `resellerLogin` and `refreshToken` refuse a reseller that is not `ACTIVE`. Login answers `INVALID_CREDENTIALS`, the same as a wrong password, so it does not confirm the password. The database also refuses a new refresh token for such a reseller.

Institute users of a suspended reseller are not affected. Their institute-scope tokens also carry a `resellerId`, and the guard ignores them on purpose.

**Unsuspending** restores login. Sessions revoked by the suspension stay revoked, so staff sign in again.

**Deletion** needs the reseller to have been suspended for at least 30 days (`GRACE_PERIOD_NOT_ELAPSED` otherwise). It moves the reseller's institutes to the built-in reseller, soft-deletes its memberships and roles, and marks the reseller `DELETED`.

Tests: `apps/api-gateway/src/admin/reseller/__tests__/reseller-suspension.integration.spec.ts` (sessions) and `e2e/api-gateway-e2e/src/admin-reseller-lifecycle.api-e2e.spec.ts` (state guards).

## Active session management (ROV-100)

All three portals expose `/en/{scope}/settings/sessions` (`admin`, `reseller`, `institute`; Hindi uses `/hi/`). The shared session hook reads tokens from the current scope's storage at request time, including after refresh-token rotation. Impersonated tabs cannot use the original account's refresh token for session management.

`mySessions(currentRefreshToken: String!)` identifies the current session by comparing the refresh-token hash with the authenticated user's active sessions. It rejects a token outside that list and returns only session metadata; token hashes never appear in GraphQL. The UI marks the current session, hides its individual revoke button, and displays device, IP, last-active and creation timestamps.

`revokeAllOtherSessions(currentRefreshToken: String!)` requires a token belonging to the authenticated user. The frontend sends the current token and refetches the list after success. The resolver uses `@NoAudit()` because the auth service emits `ALL_SESSIONS_REVOKED` without including the refresh token; the generic mutation audit would serialize this sensitive argument. Load failures offer retry, mutation failures show translated feedback, and all session labels are available in English and Hindi.

The shared login form submits through `form.handleSubmit()` and prevents native navigation for both the submit button and Enter. It uses POST as a fallback and keeps credential fields and buttons disabled while auth restores, so credentials cannot be submitted in the page URL before hydration.

Logout sends the access token in the Authorization header so the guarded server mutation runs before local credentials are cleared.

## First-Login Password Change (ROV-96)

Every newly-provisioned user is born with `users.must_change_password = true` and is forced through `changePassword` before any other resolver responds. The one way around it is a first sign-in with a WhatsApp code, which ends the temporary password instead ("Institute Portal: a code on WhatsApp").

- **DB column** — `users.must_change_password BOOLEAN NOT NULL DEFAULT false`. `IdentityService.createUser` sets it to `true`; `AuthService.changePassword` clears it (and bumps `password_changed_at`, which invalidates outstanding refresh tokens).
- **JWT claim** — when the column is true, the access token includes `mustChangePassword: true`. `JwtStrategy` copies it onto `req.user`.
- **Guard** — `MustChangePasswordGuard` is registered as an `APP_GUARD`. It runs after `GqlAuthGuard`. If `req.user.mustChangePassword === true` and the handler is not whitelisted, it throws:

  ```ts
  throw new ForbiddenException({
    code: "PASSWORD_CHANGE_REQUIRED",
    message: "You must change your password before continuing.",
  });
  ```

- **Whitelist** — handlers decorated with `@AllowWhenPasswordChangeRequired()` are reachable while the bit is set. Currently: `changePassword`, `logout`, `me`. Add the decorator on any future handler the change-password screen needs to call.
- **Frontend contract** — on receiving `code: 'PASSWORD_CHANGE_REQUIRED'` the web app redirects to `/auth/change-password`. After `changePassword(currentPassword, newPassword)` succeeds, the calling browser clears its tokens. Every browser must sign in again with the new password when its session needs renewing.

## Ending access tokens on a password change (ROV-232)

A password change revokes every refresh token, and also ends the access tokens already issued:

- `users.token_version` is raised by the same statement that stores the new password.
- Every access token carries the version it was issued with (claim `tv`).
- `TokenVersionGuard` (global, runs first) refuses a token whose `tv` is lower than the user's current version with `UNAUTHENTICATED`. It reads the version from Redis (`auth:token-version:<userId>`, 60 s cache, plus a `:floor` key that outlives the cache so a racing request cannot write a stale lower value) and falls back to the database.
- Impersonation tokens are not checked; they end with their impersonation session.

The user is signed out on every device, including the one that changed the password, and signs in again.

## Email verification (SF-045, ROV-232)

An email address typed by someone else does not prove who owns an account: the welcome message with the temporary password also goes by SMS to the phone the creator typed.

- `users.email_verified_at` is set when the user enters a 6-digit code on their Account page (`requestEmailVerification`, `verifyEmail`). The code is sent inline by `apps/notification-service` to the email address only: no SMS, no in-app message. It lives 10 minutes, allows 5 guesses, and a new one can be requested after 60 seconds.
- `IdentityService.findOrCreateUserByEmail` (first institute admin, reseller team invite, reseller creation) reuses an existing account only when its email is verified, or when the same actor created it. Otherwise it answers `unavailable` and the caller shows one generic error.
- The reason an email or phone is refused is never sent to the client (`INSTITUTE_ADMIN_UNAVAILABLE`, `TEAM_MEMBER_EMAIL_UNAVAILABLE`, `RESELLER_ADMIN_EMAIL_UNAVAILABLE`).
- Seeded users are verified. Only `roviq_admin` can update `users`, so no institute or reseller role can set the column.

## Brute-Force Lockout (ROV-209)

`LoginLockoutService` tracks failed login attempts in Redis using a sliding window and locks the account after a threshold.

| Redis key                           | TTL                        | Purpose                                                                                        |
| ----------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------- |
| `auth:failed-login:<usernameLower>` | `FAILURE_WINDOW_SECONDS`   | Failure counter; each new failure rewrites the key and extends the TTL (sliding window).       |
| `auth:locked:<usernameLower>`       | `LOCKOUT_DURATION_SECONDS` | Hard lock. While present, every login attempt is rejected before the password is even checked. |

| Env var                    | Default         | Notes                                             |
| -------------------------- | --------------- | ------------------------------------------------- |
| `MAX_LOGIN_ATTEMPTS`       | `5`             | Failures inside the window before the lock fires. |
| `LOCKOUT_DURATION_SECONDS` | `1800` (30 min) | Lock TTL.                                         |
| `FAILURE_WINDOW_SECONDS`   | `900` (15 min)  | Sliding-window length for the failure counter.    |

Behaviour:

- The key is what was typed, in lower case; a mobile number is keyed in its one canonical form (`+91` and ten digits), however it was typed. A failure by email or mobile number also counts against the Campilot ID of every account it found, and an account whose Campilot ID is locked is left out of the attempt (`ACCOUNT_LOCKED` when none is left), so the three ways of naming one account share its limit.
- On the `MAX_LOGIN_ATTEMPTS`-th failure the service writes the lock key and emits an `ACCOUNT_LOCKED` row into `auth_events`.
- A successful login clears `auth:failed-login:*` but **leaves any active lock in place** — a stale success cannot rescue a locked account, the lock TTL must elapse.
- Locked-account login response:

  ```ts
  throw new UnauthorizedException({
    code: "ACCOUNT_LOCKED",
    message: "Too many attempts. Try again in 30 minutes.",
  });
  ```

- Username matching is case-insensitive (`usernameLower`) so attackers cannot defeat the counter by toggling case.

## Request limits (ROV-400)

Two things bound what one client can ask of the API gateway: a count of requests, and the size of one GraphQL operation. The per-account lockout above is separate and unchanged.

### Request counts

`RateLimitGuard` (`apps/api-gateway/src/common/rate-limit/`) is the first global guard. It counts every handler call in Redis (`REDIS_KEYS.RATE_LIMIT`, one counter per bucket, subject and one-minute window) and refuses a call over a limit with `TOO_MANY_REQUESTS` (HTTP 429 on a REST route) and the message "Too many requests. Try again in N seconds."

- **What is one call.** Each GraphQL root field is one call, so a request with ten aliased fields counts ten. A subscription counts once, when it starts, against its user; the events it then receives count nothing. Handlers of NATS events are not requests and are not counted.
- **Who is counted.** The client address (`req.ip`, see "Client address" below) and, when the request carries a valid access token, the user. A WebSocket connection has no address of its own, so a subscription counts against the user only.
- **Buckets** (`rate-limit.buckets.ts`), each per minute:

| Bucket              | Limit            | Applies to                                                                                                                                                                                                                    |
| ------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `general`           | 3000 per address | every call                                                                                                                                                                                                                    |
| `user`              | 600 per user     | every call with a valid access token                                                                                                                                                                                          |
| `signIn`            | 60               | `adminLogin`, `resellerLogin`, `instituteLogin`, `selectInstitute`, `switchInstitute`, `selectSignInAccount`                                                                                                                  |
| `refresh`           | 120              | `refreshToken`                                                                                                                                                                                                                |
| `password`          | 10               | `changePassword`, `setPassword`, `setPasswordWithCode`                                                                                                                                                                        |
| `oneTimeCode`       | 10               | `requestEmailVerification`, `verifyEmail`, `adminVerifyImpersonationOtp`, `resellerVerifyImpersonationOtp`, `requestSignInCode`, `verifySignInCode`, `requestSetPasswordCode`, `requestPhoneChangeCode`, `confirmPhoneChange` |
| `passkey`           | 30               | the four passkey challenge and verification operations                                                                                                                                                                        |
| `impersonation`     | 20               | `adminStartImpersonation`, `resellerStartImpersonation`, `impersonateUser`, `exchangeImpersonationCode`                                                                                                                       |
| `publicLookup`      | 30               | `verifyTC`                                                                                                                                                                                                                    |
| `webhook`           | 600              | every route under `/api/webhooks/`                                                                                                                                                                                            |
| `messagingProvider` | 10               | `adminFindMessagingSenderNumbers` (each call asks the WhatsApp provider)                                                                                                                                                      |

A named bucket is counted for the address and, when signed in, for the user as well, each against the same limit. A handler joins a bucket with `@RateLimit('<bucket>')`; a new sign-in, password, code or impersonation operation needs the decorator.

- **Why these numbers.** A whole institute office reaches the API from one address, so the address limits are loose and the user limit does the work. Measured on the dev app: loading the institute dashboard sends 14 root fields, so 600 a minute is about 40 dashboard loads a minute for one person. A sign-in is one call, or two with the institute choice; 60 a minute for one address is thirty people signing in within the same minute, which covers the start of a working day in one office.
- **Left out:** the health routes (`@NoRateLimit()`), which must keep answering a probe and reuse their answer for 5 seconds.
- **When Redis cannot be reached** the call goes through and a warning is logged. The limit protects the service and must not be what stops it.
- **`RATE_LIMIT_MULTIPLIER`** multiplies every limit. Production leaves it unset (1). The e2e stack (`docker/compose.e2e.yaml`) and the integration project (`setupTestEnv`) set 1000, because every test sends its requests from the one address of the test runner; `rate-limit.integration.spec.ts` sets its own small limits. An e2e API spec run against the **dev** gateway meets the production limits: 60 sign-ins a minute.

### Operation size

A validation rule (`apps/api-gateway/src/common/query-limits/query-limits.ts`) refuses an operation before any resolver runs when it is over a limit, and the message names the limit ("Query is 13 levels deep; the limit is 12").

| Limit                                       | Default | Variable                  | Largest the web app sends |
| ------------------------------------------- | ------- | ------------------------- | ------------------------- |
| Depth (a root field is 1)                   | 12      | `GRAPHQL_MAX_DEPTH`       | 6                         |
| Fields in the operation, fragments expanded | 400     | `GRAPHQL_MAX_FIELDS`      | 106                       |
| Root fields, aliases counted                | 10      | `GRAPHQL_MAX_ROOT_FIELDS` | 2                         |

The last column was measured over the 381 operations in `apps/web` and `libs/frontend` and the 611 in the e2e suites (largest there: depth 5, 29 fields, 1 root field). An operation that only introspects is not measured: introspection is off in production, and the schema download in development is deeper than any operation of the app. In production the server also leaves "Did you mean …?" out of its validation messages (`hideSchemaDetailsFromClientErrors`).

### Client address

`req.ip` is what sessions (`refresh_tokens.ip_address`, shown on the Sessions page), `auth_events`, audit rows and impersonation records store, and what the request limits count. Behind a reverse proxy it is the proxy's address unless the API is told how many proxies stand in front of it: `TRUST_PROXY_HOPS` (`apps/api-gateway/src/common/http/trust-proxy.ts`). With a count of n, Express takes the address n hops from the right of `X-Forwarded-For`, which is the one the outermost trusted proxy saw; an address the client writes into the header itself is to the left of it and is not believed. The value is a count, never "trust all". Unset or 0 keeps the connection's own address (local development). `docker/compose.staging.yaml` sets 1.

## Impersonation

### Mutations (ROV-93)

The flat impersonation resolver is gone. Each scope owns its own mutations and the only resolver kept on `auth/impersonation.resolver.ts` is the unauthenticated code-exchange endpoint.

| Scope               | Start                        | Verify OTP                       | End                        |
| ------------------- | ---------------------------- | -------------------------------- | -------------------------- |
| platform            | `adminStartImpersonation`    | `adminVerifyImpersonationOtp`    | `adminEndImpersonation`    |
| reseller            | `resellerStartImpersonation` | `resellerVerifyImpersonationOtp` | `resellerEndImpersonation` |
| institute           | `impersonateUser`            | _n/a (no OTP gate)_              | `endImpersonation`         |
| _(unauthenticated)_ | `exchangeImpersonationCode`  | —                                | —                          |

Update any tooling, sequence diagrams, or audit-log filters that referred to the old flat names.

### Who may be a target

`startImpersonation` settles the institute before it reads anything about the person:

- **Reseller**: the institute is read as the reseller (`withReseller`), so only one of its own institutes is found. The same read runs again when the OTP is verified.
- **Institute**: the target institute is the caller's own.
- **Platform**: any institute.

The person must then hold an active membership in that institute and an active account. Every target that fails one of these answers `IMPERSONATION_TARGET_INVALID` with the same message, whatever the reason.

### OTP Gate (ROV-94)

A new `institutes.require_impersonation_consent BOOLEAN NOT NULL DEFAULT false` column drives the OTP gate together with the impersonator's scope:

| Impersonator scope          | OTP required?                                                         |
| --------------------------- | --------------------------------------------------------------------- |
| Reseller                    | Always                                                                |
| Platform                    | Only when target institute has `require_impersonation_consent = true` |
| Institute (intra-institute) | Never (CASL ability + role hierarchy still apply)                     |

Flow when the OTP gate fires:

1. Caller invokes `<scope>StartImpersonation(input)`.
2. Backend generates a 6-digit OTP and parks the whole request (impersonator, target, reason, IP, recipient) at Redis key `impersonation-otp:{requestId}` with `EX 300` (5 min). It emits `NOTIFICATION.auth.security` with `eventType: 'IMPERSONATION_OTP'`; the notification-service sends it inline to the institute's longest-standing active `institute_admin`. **No `impersonation_sessions` row exists yet**, so an abandoned request never shows up as an active session.
3. Resolver returns `{ sessionId, requiresOtp: true }` instead of `{ code }`. `sessionId` here is the pending request id.
4. Institute admin reads the OTP and shares it with the impersonator out-of-band.
5. Caller submits `<scope>VerifyImpersonationOtp(sessionId, otp)`.
   - Only the user who started the request may verify it; anyone else is refused without spending an attempt.
   - With the right OTP the scope checks of the start step run again (same scope, reseller membership still active, institute still owned by that reseller) before the session is written.
   - Every attempt is reserved with an atomic `INCR` on `impersonation-otp:{requestId}:attempts` before the OTP is compared, so parallel guesses cannot share an attempt; after **3 wrong attempts** the request is deleted.
   - Correct OTP consumes the request with `GETDEL`, writes the session row with `otp_verified_at` and `otp_verified_by` (the admin the OTP went to), and returns the same `{ code }` payload the no-OTP path returns.
6. When OTP is not required (institute has consent disabled and impersonator is platform), `startImpersonation` returns `{ code, requiresOtp: false }` directly.

### Who may impersonate whom (ROV-94)

- Starting impersonation and verifying its OTP need `impersonate User` in every scope. By default: `platform_admin`, `platform_support`, `reseller_full_admin`, `reseller_support_admin`, `institute_admin` and `principal`.
- **Reseller**: the institute's `reseller_id` must equal the `resellerId` in the caller's token, and that reseller membership must still be active.
- **Intra-institute** (`canImpersonateInstituteRole()` in `@roviq/common-types`): the target's role must rank strictly below the caller's (`INSTITUTE_ROLE_RANK`), counting every membership the target holds in the institute. A caller without full control (the principal by default) may additionally act only as a teacher, student or parent; other staff roles hold abilities a principal lacks (fees, health records, counselor notes, system settings) and are reachable only by the institute admin. An institute admin cannot impersonate another institute admin. Any role granting `manage all` ranks with the institute admin whatever it is called; other custom roles rank as staff.
- **No nesting**: an impersonation token can neither start nor OTP-verify another impersonation.
- The impersonation token carries the same `resellerId` claim as a normal institute token, lasts 15 minutes and has no refresh token.
- The membership checked at start is pinned in the OTP request and the one-time code; `exchangeImpersonationCode` issues the token for exactly that membership.
- `exchangeImpersonationCode` issues no token if the session was ended or has expired since the code was created.
- **View-only sessions (ROV-183).** Impersonation must not hand someone writes their own role withholds. A reseller user below `reseller_full_admin`, and a platform user whose role lacks `manage all` (`platform_support`), hold read-only roles, so the session they open is view-only: `exchangeImpersonationCode` looks up the impersonator's role and adds `impersonationReadOnly: true` to the token. `ImpersonationSessionGuard` then refuses every GraphQL mutation except `endImpersonation` and `fileDownloadUrl`, and every non-GET HTTP call, with `IMPERSONATION_READ_ONLY`. `fileDownloadUrl` is allowed because it only reads: it is a mutation so that opening a sensitive file is audited (ROV-301). It is enforced there and not through CASL because many mutations carry no `@CheckAbility`. A `platform_admin` session and intra-institute sessions are never view-only (the latter are bounded by the role-rank rule). The banner shows "View only" and the Apollo error link raises one toast for a refused write.
- **Notifications and devices (ROV-314).** Any impersonated session, view-only or not, may list and count the target's notifications but is refused (`FORBIDDEN`) on `markNotificationRead`, `markAllNotificationsRead`, `archiveNotification`, `registerDeviceToken` and `unregisterDeviceToken`, so support cannot clear a person's alerts or send their push messages to a device of its own.
- `canImpersonateUser(targetUserId)` (institute scope, needs `impersonate User`) answers whether `impersonateUser` would accept the target, using the same rule. The institute "View as" button renders only on `true`, so it is not offered for a member whose role is equal to or above the caller's.
- **Live session list.** Opening a session emits `IMPERSONATION.session_started`; ending, revoking or sweeping one emits `IMPERSONATION.session_ended`. Platform subscriptions `adminImpersonationSessionCreated` / `adminImpersonationSessionEnded` carry only the session id and impersonator scope; the admin sessions page re-reads `adminImpersonationSessions` (which checks `read AuditLog`) on each. Sessions ended by a database trigger (reseller suspended, team member deactivated) emit nothing, and an event can be missed while the socket connects, so the page also re-reads every 15 seconds.
- Frontend: a tab holding `roviq-impersonation-token` loads the impersonated user through `me` (`AuthProvider` `currentUserQuery`) and acts as that user, whether or not the impersonator has a session of their own in the browser. A rejected token is dropped and the tab is signed out.

### Ending and revoking a session (ROV-94)

`adminEndImpersonation`, `resellerEndImpersonation` and `endImpersonation` all call `ImpersonationService.endImpersonation(sessionId, actor)`:

| Caller                                                                    | Result                                                  |
| ------------------------------------------------------------------------- | ------------------------------------------------------- |
| The impersonator, or the impersonated user (from the impersonation token) | `ended_reason = 'manual'`                               |
| A platform user with `impersonate User`                                   | `revoked` — any session                                 |
| A reseller user with `impersonate User`                                   | `revoked` — sessions started by their own reseller team |
| An institute user with `impersonate User`                                 | `revoked` — sessions into their own institute           |
| Anyone else, or an impersonation token for a different session            | `FORBIDDEN`                                             |

Either way the next request with that impersonation token fails with `IMPERSONATION_ENDED`.

### Session Revocation Guard

`ImpersonationSessionGuard` (in `apps/api-gateway/src/auth/middleware/impersonation-session.guard.ts`) is registered as an `APP_GUARD` and short-circuits any request whose bearer token carries a revoked or expired impersonation session.

Because `APP_GUARD` runs BEFORE the per-resolver `GqlAuthGuard` has populated `req.user` (via passport-jwt), the guard cannot rely on `req.user` for HTTP requests. It therefore self-verifies the JWT from the `Authorization: Bearer …` header using `JWT_SECRET` and reads the impersonation claims directly. An earlier version only read `req.user` and silently no-op'd on the HTTP path, so `endImpersonation` never actually stopped in-flight impersonation tokens — fixed by the header-fallback decode. The subscription path still reads `req.user` because graphql-ws has no Authorization header and the `onConnect`/`context()` wrapper in `app.module.ts` is the authoritative source there.

`endImpersonation` writes both a cache `del` AND a `${key}:tombstone` marker (TTL > session cache TTL) so a concurrent guard mid-lookup can't repopulate a stale "not-ended" entry. The tombstone is checked before the cache read.

### Starting and ending in the web app (ROV-101)

- **Where it starts.** Admin portal: institute → Users tab. Reseller portal: institute → Users tab (`resellerListUsers`; `reseller_full_admin` holds `read User` for this). Institute portal: "View as" on the staff and student detail pages. Each shows the action only with `impersonate User` and only for an active user with an active membership in that institute; the server still decides (role rank, reseller ownership, OTP).
- **The new tab.** `ImpersonateUserDialog` asks for a reason (≥10 characters) and, when `requiresOtp` comes back, the institute admin's 6-digit code. The tab is opened on the click, before the request, so popup blockers allow it; it is then pointed at `<institute portal>/<locale>/auth/impersonate?code=…` with `opener` cleared. The institute portal's origin is `NEXT_PUBLIC_INSTITUTE_URL` when set (production: `https://app.roviq.com`), otherwise the current host without its `admin.`/`reseller.` label.
- **The code exchange page** trades the one-time code for the token and keeps it in `sessionStorage` only, so it dies with the tab and never touches a session the browser holds on that portal. It then loads the dashboard with a full page load, not a client-side navigation: the tab has already restored whatever session the browser holds on that portal, and only a fresh load makes it act as the impersonated user from the first render. The banner shows the impersonated person's name in the current language, falling back to the username. A spent or unknown code shows "Code expired or invalid"; error text is always translated, never the server's message.
- **Ending.** "Exit Impersonation" calls `endImpersonation` first, so the session stops showing as active, then drops the token and closes the tab. Token expiry and a server refusal (`IMPERSONATION_ENDED`, e.g. after a reseller suspension) show the same "session ended" notice. Browsers may refuse `window.close()`, so the notice keeps a "Close tab" button.

### Session Management UI (ROV-144)

Read models over `impersonation_sessions` surface sessions for review and termination:

| Query                                                         | Scope    | Returns                                     |
| ------------------------------------------------------------- | -------- | ------------------------------------------- |
| `adminImpersonationSessions(activeOnly, sessionId, first)`    | platform | All sessions across scopes (newest first)   |
| `resellerImpersonationSessions(activeOnly, sessionId, first)` | reseller | Sessions started by the reseller's own team |

Both return `ImpersonationSessionModel` — the row plus resolved display names (impersonator, target user, OTP verifier) and the target institute name, with a derived `status` of `ACTIVE` / `ENDED` / `EXPIRED` (from `endedAt` then `expiresAt`). RLS on `impersonation_sessions` grants resellers full read, so `listSessions` enforces the team scope explicitly by filtering impersonators to the reseller's `reseller_memberships`.

The audit-log filter (`AuditLogFilterInput`) gained three impersonation fields, used by the admin audit page:

- `impersonatedOnly` — rows written during any impersonation session (`impersonation_session_id IS NOT NULL`).
- `impersonatorScope: [String!]` — restrict to impersonator scopes (joins `impersonation_sessions`; the join is added only when this filter is set).
- `impersonationSessionId` — the audit entries recorded during one session (powers the detail panel).

Frontend:

- **Admin** (`/admin/audit-logs`, Impersonation tab) — an impersonator-scope multi-select filter, and a session detail side-panel (opened from an audit row) showing session metadata plus every audit entry recorded during that session.
- **Reseller** (`/reseller/audit/impersonation`) — a sessions table with status badges, a **Terminate** action on active sessions (`resellerEndImpersonation`), and an institute filter sourced from `resellerInstitutes`.

E2E fixtures live in `libs/database/src/seed/e2e/impersonation.ts` (one active + one ended reseller-scoped session, one active platform session).

## Auth Events (ROV-96)

`AuthEventService.emit()` writes one `auth_events` row per auth lifecycle step, straight to PostgreSQL under `withAdmin` (no NATS, so a NATS outage never drops a failed-login record). Calls are fire-and-forget: a failed insert is logged and never fails the login. `auth_events` is separate from `audit_logs` by design. Platform admins read it through `adminAuthEvents`.

| `event_type`           | Emitted by                                                                                                                       | Columns and `metadata`                                                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOGIN_SUCCESS`        | `adminLogin`, `resellerLogin`, `instituteLogin`, `selectInstitute`, passkey sign-in (each also sends the new-login notification) | `portal`, `scope` (always equal), `tenant_id` or `reseller_id`, `membership_id`, `auth_method` (`password` / `passkey`), ip, user agent                                       |
| `LOGIN_FAILED`         | every refused sign-in attempt                                                                                                    | `portal`, `auth_method`, `failure_reason`; `scope`, `tenant_id`, `reseller_id` are always NULL; `user_id` is set when an account matched, otherwise `metadata.username_lower` |
| `LOGOUT`               | `logout`                                                                                                                         | `scope`, `tenant_id` or `reseller_id`, `membership_id`                                                                                                                        |
| `TOKEN_REFRESH`        | `refreshToken`                                                                                                                   | `scope`, `tenant_id` or `reseller_id`, `membership_id`, ip                                                                                                                    |
| `INSTITUTE_SWITCH`     | `switchInstitute`                                                                                                                | `scope='institute'`, `membership_id` (the target), `metadata: { from_tenant_id, to_tenant_id }`                                                                               |
| `IMPERSONATION_START`  | `exchangeImpersonationCode`                                                                                                      | `user_id` and `scope` are the impersonator's, `tenant_id` the target institute, `metadata: { target_user_id, target_tenant_id, session_id }`                                  |
| `IMPERSONATION_END`    | `endImpersonation` (all scopes), reseller suspension, expiry sweep                                                               | `user_id` and `scope` are the actor's (the impersonator's on expiry), `metadata: { session_id, ended_reason }` (`manual` / `revoked` / `expired`)                             |
| `PASSWORD_CHANGE`      | `changePassword`                                                                                                                 | always followed by `ALL_SESSIONS_REVOKED`                                                                                                                                     |
| `ALL_SESSIONS_REVOKED` | `changePassword`, `revokeAllOtherSessions`, refresh-token reuse, reseller suspension                                             | `metadata.reason`: `password_change`, `user_initiated`, `token_reuse`, `reseller_suspended`                                                                                   |
| `ACCOUNT_LOCKED`       | `LoginLockoutService`, on the attempt that reaches the threshold                                                                 | `portal`, `failure_reason = TOO_MANY_ATTEMPTS`, `metadata: { username_lower, attempts, lockout_seconds }`                                                                     |
| `PASSKEY_REGISTER`     | passkey registration                                                                                                             | `metadata: { passkey_id, device_type, backed_up, aaguid }`                                                                                                                    |

- **`membership_id`** is the membership of the session, in the table `scope` names (`memberships`, `reseller_memberships` or `platform_memberships`), so it has no foreign key; it is NULL for events with no session. `user_id` has no foreign key either: the log outlives the user row.
- **Append-only.** No application role may change or remove a row: `roviq_admin` holds SELECT and INSERT only (policies `auth_events_admin_select`, `auth_events_admin_insert`), and the triggers `auth_events_append_only` and `auth_events_no_truncate` (function `forbid_row_change()`) refuse UPDATE, DELETE and TRUNCATE for every role, the owner included. Removing rows, for example for data erasure, needs the owner to disable the triggers in a migration.
- **`portal` vs `scope`.** `portal` is the entry point the request came through (`platform` / `reseller` / `institute`), known before any authentication. `scope` is the authority of the session that was granted. A refused attempt has a portal and never a scope; a granted session has both and they are equal. Events with no entry point (token refresh, expiry sweep) have no portal.
- **`failure_reason`** is an `AuthFailureReason` code from `@roviq/common-types`. It is internal detail: the API answers all of them with the same `INVALID_CREDENTIALS` (or `ACCOUNT_LOCKED`) error.

| `failure_reason`              | Meaning                                                             |
| ----------------------------- | ------------------------------------------------------------------- |
| `UNKNOWN_USER`                | No account has the submitted username                               |
| `INVALID_PASSWORD`            | Account exists, wrong password                                      |
| `ACCOUNT_INACTIVE`            | Account exists but is not `ACTIVE`                                  |
| `ACCOUNT_LOCKED`              | Attempt made while the username was locked out                      |
| `NO_PORTAL_ACCESS`            | Credentials valid, no usable membership in that portal              |
| `PASSKEY_UNKNOWN`             | Passkey credential is not registered                                |
| `PASSKEY_VERIFICATION_FAILED` | Registered passkey, signed response failed verification             |
| `SIGN_IN_CODE_INVALID`        | A wrong code was typed for a sign-in code request                   |
| `TOO_MANY_ATTEMPTS`           | On `ACCOUNT_LOCKED`: the attempt that reached the lockout threshold |

- Database guards on `auth_events`: `chk_auth_events_event_type`, `chk_auth_events_portal`, `chk_auth_events_scope` and `chk_auth_events_failure_reason` restrict the value sets; `chk_auth_events_login_portal` requires a portal on `LOGIN_SUCCESS` / `LOGIN_FAILED` / `ACCOUNT_LOCKED`; `chk_auth_events_login_success_scope` requires `scope = portal`; `chk_auth_events_refused_attempt` requires a failure reason and forbids scope, tenant and reseller on refused attempts.
- Expiry: `ImpersonationExpirySweeper` runs `ImpersonationService.expireOverdueSessions()` every minute. It sets `ended_at = expires_at`, `ended_reason = 'expired'` on sessions past `expires_at` and writes `IMPERSONATION_END` with the impersonator as `user_id`. The claiming `UPDATE … RETURNING` is atomic, so several gateway replicas record each session once. Such a session still lists as `EXPIRED`, not `ENDED`.

## IdentityService Boundary (ROV-209)

Institute services (student, staff, guardian, admission, …) and Temporal activities **must not** write to `users`, `memberships`, `platform_memberships`, or `reseller_memberships` directly. All identity writes go through `IdentityService` (DI provider in `AuthModule`):

- Argon2id-hashes a freshly-generated temporary password.
- Inserts the `users` row with `must_change_password = true`.
- Creates the appropriate membership row(s) inside the same transaction wrapper.
- Emits `NOTIFICATION.user.created` so the notification-service can deliver welcome credentials (Campilot ID + temp password) inline, stored nowhere.

This gives us one place to enforce password policy, audit the creation event, and (in future) plug in passkey provisioning. Reviews should reject any new `db.insert(users)` / `db.insert(memberships)` outside `auth/identity.service.ts`.

## Sign-in details for staff and guardians (ROV-315)

A staff member or guardian the institute creates gets a new account and is sent its Campilot ID and temporary password. `SignInDetailsService` (`apps/api-gateway/src/institute/sign-in-details/`) does the sending.

- **When**: on `createStaffMember`, on `createGuardian`, on `createStudent` with a new guardian, and when the admission workflow creates a guardian. Nothing is sent when the workflow or `createStudent` links an existing guardian: that person already has a password.
- **Where**: only to real addresses. A `…@roviq.placeholder` email (`isPlaceholderEmail`) is dropped, so `UserCreatedEvent.email` may be null. A person with neither a real email nor a phone gets nothing.
- **Message**: with scope `institute` the copy names the institute and the sign-in page, `INSTITUTE_PORTAL_URL` (default `http://localhost:<WEB_PORT>`) plus `/login`. The first institute admin gets the same copy. A reseller team member or platform user gets the general welcome with their own portal's sign-in page (`RESELLER_PORTAL_URL`, `ADMIN_PORTAL_URL`; `docs/deployment.md` → "Notification delivery").
- **Resend**: `resendStaffSignInDetails(staffProfileId)` (`update Staff`) and `resendGuardianSignInDetails(guardianProfileId)` (`update Guardian`). The profile is read through its live view under `withTenant`, so another institute's id answers `STAFF_NOT_FOUND` / `GUARDIAN_NOT_FOUND`. Then, in order:
  - no real address → `SIGN_IN_CONTACT_MISSING` (422);
  - the person has set a password → `SIGN_IN_ALREADY_COMPLETED` (409);
  - more than one per person per minute or five per day → `TOO_MANY_REQUESTS` (Redis `auth:sign-in-resend:<userId>:minute` / `:day`);
  - `IdentityService.reissueTempPassword` sets a new temporary password, ends the old one's sessions, and returns null if the person set a password meanwhile (→ `SIGN_IN_ALREADY_COMPLETED`).
- **Status**: `Staff` and `Guardian` carry `signInStatus` (`SIGNED_IN`, `DETAILS_SENT`, `SEND_FAILED`, `NOT_SENT_NO_CONTACT`, `NOT_SENT`) and `signInDetailsSentAt`. They come from `users.must_change_password` and the latest `USER_WELCOME` row per channel in `notification_deliveries` for this institute, read in two queries per list.
- The temporary password is never in a GraphQL response, a log line, an audit row or a stored notification.

## People and phone numbers (ROV-292)

A mobile number is not a person: one parent's number is on several children, numbers are recycled, and front-desk staff type what the form says. So a typed number never identifies an account.

| Rule                                                                                                                                                                                                                                                                                                                       | Where it is enforced                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Creating a student, a staff member or a bulk-import row always creates a new user. Nothing is looked up by number.                                                                                                                                                                                                         | `StudentService.create`, `StaffService.create`, `bulk-student-import.activities.ts`                                                                                                                                                                                                                                 |
| A guardian is matched by number by the admission workflow only, among the **active guardians of the same institute** (a sibling's parent), only on a number that staff recorded (not one the guardian typed into their own profile), and only when exactly one guardian has it. In every other case a new user is created. | `findActiveGuardianByPhone` in `auth/tenant-user-profile.ts`, used by the admission `linkGuardians` activity. `createGuardian` and `createStudent` with a new guardian always create one (`createGuardianAccount`); staff link a sibling with `linkGuardianToStudent` or the `guardianProfileId` of `createStudent` |
| The typed number is stored as unverified contact data and may repeat across users. Only a verified number has one owner, and a changed number becomes unverified (trigger `phone_numbers_guard_verified`); a person's own change is saved verified, after a code.                                                          | Partial unique index `phone_numbers_country_code_number_key` (`WHERE is_verified = true AND deleted_at IS NULL`)                                                                                                                                                                                                    |
| Each institute keeps its own copy of a person's name, demographics and picture. Another institute of the same person cannot read or change it.                                                                                                                                                                             | `tenant_user_profiles` (tenant RLS, unique on `tenant_id, user_id`), written by `ensureTenantUserProfile` / `updateTenantUserProfile` inside `withTenant`                                                                                                                                                           |
| `user_profiles` is the account-level name and picture. Institute code creates it with the user and never changes it afterwards; only the user does (`updateMyProfile`, `setMyProfilePhoto`). The platform and reseller portals read it.                                                                                    | `IdentityService.ensureUserProfile` (insert only); `roviq_app` has no write policy on the table                                                                                                                                                                                                                     |
| A membership created through `IdentityService` gets the institute copy from the account name.                                                                                                                                                                                                                              | `IdentityService.createMembership`, `IdentityService.createFirstAdminMembership`                                                                                                                                                                                                                                    |
| `users.origin_tenant_id` names the institute whose staff created an account. It is empty for an account the platform or a reseller created, it never changes, and no institute or reseller role can read or write it.                                                                                                      | Every institute path passes `originTenantId` to `IdentityService.createUser` (student, staff, guardian, bulk import, the admission workflow, bots); trigger `users_keep_origin_tenant`; column grants on `users`                                                                                                    |
| The institute role adds a membership only for an account its own institute created, or for a person who is already an active member there (a second role). Any other insert is refused by PostgreSQL. A membership never moves to another user or institute.                                                               | Triggers `memberships_guard_user` and `memberships_keep_user_and_tenant`                                                                                                                                                                                                                                            |
| An institute's first admin is an account the platform or a reseller created. Its membership is written as the platform role, and only when the institute's `first_admin_user_id` is that user.                                                                                                                             | `IdentityService.createFirstAdminMembership`, called by the institute setup                                                                                                                                                                                                                                         |
| An institute reads the account tables (`users`, `phone_numbers`, `user_profiles`, the person's addresses and documents, and user-level files) only for a person with a membership there that is not deleted. After a membership is deleted the institute keeps its own copy and nothing else.                              | The `*_app_select` policies of those tables and `filePolicies` (`AND m.deleted_at IS NULL`)                                                                                                                                                                                                                         |

### Leaving an institute (ROV-382)

A membership ends when the last profile that uses it is deleted, and comes back when a profile is restored.

| Rule                                                                                                                                                                                                                                                                                                                                          | Where it is enforced                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deleting a student, a staff member or a guardian also soft-deletes the membership the profile uses, in the same transaction, unless another live profile (student, staff, guardian or bot) uses the same membership. A member with no profile at all is never touched.                                                                        | `decideMembershipEnd` and `endMembership` in `auth/membership-lifecycle.ts`, called by the three `softDelete` repository methods                                                                                 |
| Restoring a profile restores the same membership row, so attendance, marks, leave and timetable rows that refer to it still do.                                                                                                                                                                                                               | `restoreMembership`, called by the three `restore` repository methods                                                                                                                                            |
| A caller cannot delete a profile that would end their own membership (`CANNOT_REMOVE_OWN_MEMBERSHIP`).                                                                                                                                                                                                                                        | `decideMembershipEnd`; CHECK `chk_membership_not_ended_by_self` (`deleted_by <> user_id`)                                                                                                                        |
| Removing or bringing back a member whose role allows `manage all` needs a caller whose own live, active membership of the institute allows it too (`FULL_CONTROL_REQUIRED`); the whole delete or restore is refused and nothing is written. `delete` or `restore` on Student, Staff or Guardian alone does not decide who runs the institute. | `decideMembershipEnd` and `decideMembershipRestore`, which read the caller's role inside the transaction                                                                                                         |
| A restore brings a membership back only when it ended with a profile: one of its profiles carries the same `deleted_at`, written in the same transaction. A membership the platform ended, or a revoked one, stays as it is; the profile is restored without it.                                                                              | `endMembership` (`at`), `decideMembershipRestore`                                                                                                                                                                |
| An institute keeps at least one active member whose role allows `manage all` (`LAST_ADMIN_CANNOT_BE_REMOVED`). The platform role is exempt: it closes institutes.                                                                                                                                                                             | `decideMembershipEnd`; trigger `memberships_keep_full_control_member`, which also covers a status change                                                                                                         |
| The refresh tokens opened with a membership are revoked (reason `ADMIN_REVOKED`) when it is deleted or stops being `ACTIVE`, whatever code changed it. A new session for it is refused.                                                                                                                                                       | Trigger `memberships_revoke_sessions`; `guard_refresh_token`                                                                                                                                                     |
| An access token issued before the membership ended carries no ability: every operation behind `@CheckAbility` answers `FORBIDDEN` until the token expires.                                                                                                                                                                                    | `AbilityFactory.createForUser`                                                                                                                                                                                   |
| The institute then reads nothing about the person from the account tables. The Deleted lists and the records that name a member (attendance, leave) read the institute's own copy.                                                                                                                                                            | The `*_app_select` policies above; `listDeleted` joins `tenant_user_profiles`; the name lookups in the attendance and leave repositories read `memberships` including ended rows                                 |
| A person who was removed returns by restore from the Deleted list: the same profile and the same membership. A membership has at most one profile of each kind, deleted ones included, so a second record of that kind for the same membership is refused by PostgreSQL.                                                                      | Unique `membership_id` on `student_profiles`, `staff_profiles`, `guardian_profiles` and `bot_profiles`                                                                                                           |
| Every membership of an institute is inserted in one place. When the user held that role there before and the membership ended, the same row comes back (live, `ACTIVE`) instead of a second one, so the unique rule on (user, institute, role) holds and history keeps pointing at it.                                                        | `insertOrRestoreMembership` in `auth/membership-lifecycle.ts`, used by `IdentityService`, the student, staff, guardian and bot repositories and the admission workflow; `membership-insert-single-place.spec.ts` |

A person with two roles in one institute has two memberships; each ends with its own last profile.

### Roles of staff

`createStaffMember` takes the new member's role and `changeStaffRole` changes it. The rules are
pure functions in `@roviq/common-types` (`canAssignStaffRole`, `canReplaceStaffRole`), applied by
`auth/role-assignment.ts` inside the institute transaction that writes. The caller's role is the
one of their live, active membership at that moment, not the one their token names. A write locks
both memberships and both roles until it commits, so a role lowered, edited or deleted at the same
moment is seen as it is then.

| Rule                                                                                                                                                                                                                                      | Refusal                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| The caller holds `create Staff` (adding) or `update Staff` (changing)                                                                                                                                                                     | `FORBIDDEN`               |
| The role is a live role of the caller's institute, and not the one its bots hold (`is_system`)                                                                                                                                            | `ROLE_NOT_FOUND`          |
| A default role ranks strictly below the caller's own (`INSTITUTE_ROLE_RANK`), and is never `student` or `parent`. A custom role is given only by a caller with full control, and is ranked by its abilities, never by the name it carries | `ROLE_NOT_ASSIGNABLE`     |
| When changing, the member's role now follows the same rule, and a role with full control is never taken away                                                                                                                              | `MEMBER_ROLE_PROTECTED`   |
| Nobody changes their own role                                                                                                                                                                                                             | `CANNOT_CHANGE_OWN_ROLE`  |
| One membership per person, institute and role, ended ones included                                                                                                                                                                        | `MEMBER_ALREADY_HAS_ROLE` |

`assignableStaffRoles` answers with the roles the caller may give, and with a `staffProfileId` none
when the caller may not change that member; the screens show only what it returns. A changed role
applies at the member's next token refresh (an access token lasts 15 minutes), because the access token carries `roleId`. The audit
row holds the old and the new role (`markAuditChanges`).

PostgreSQL holds two of the rules on every path: `memberships_keep_full_control_role` (the last
member with full control keeps it; the platform role is exempt) and `memberships_staff_member_role`
(the membership of a staff record never becomes the default `student` or `parent` role).

Until a person can claim an account by OTP, a person in two institutes has two logins. Only the platform role can add an existing account to a second institute.

## CASL Authorization

### Backend

- `AbilityFactory` creates abilities per request from `Membership.abilities` + `Role.abilities`
- `@CheckAbility({ action, subject })` decorator + `AbilityGuard` for resolver-level checks
- `@CurrentAbility()` param decorator for imperative checks in resolver body
- **Row conditions fail closed.** A rule may carry a condition (own leaves, own children, assigned sections). `AbilityGuard` checks the subject type, so an operation must apply the condition to the rows itself, and says so with `@CheckAbility({ action, subject, rows: 'scoped' })`. Without the declaration the guard refuses (`FORBIDDEN`) a caller who holds the pair only through rules with a condition, or whose unconditional rule is narrowed by a conditional `cannot` rule; a caller with an unconditional rule passes. Declare `rows: 'scoped'` only when the operation does one of these with the caller's ability: adds a `caslToSqlWhere` predicate to the query, checks `ability.can(action, subject(type, row))` on the row before using it, filters each subscription event the same way, or finds its rows from the caller's token alone
- `apps/api-gateway/src/__tests__/row-scope-coverage.spec.ts` keeps the declarations honest. An institute operation on a pair that a default role holds only with a condition must declare `rows: 'scoped'` or be listed with a reason in `ROW_SCOPE_UNDECLARED`. Every declared operation is in `ROW_SCOPE_COVERAGE` (`row-scope-coverage.ts`) with how it applies the condition and the spec in which a conditional role is allowed a row inside its condition and refused one outside. A declared handler must receive the ability (`@CurrentAbility()`, `@CurrentReadAccess()`, `AbilityRequestContext`) or the token (`@CurrentUser()`). Every field of a conditional default rule must have a column in its module's predicate, and every `$user.…` variable must be one `substitute-user-vars.ts` supplies
- Role abilities cached in Redis for 5 minutes: `casl:role:{tenantId}:{roleId}` for an institute caller, `casl:role:{roleId}` for a reseller or platform caller. A role that is not found is not cached
- An institute caller's role and membership are loaded as the institute role (`RoleRepository.findInstituteAbilities`, `MembershipAbilityRepository`), so a role or membership of another institute gives no abilities. Reseller and platform roles, and sign-in, are read as the platform role
- Platform scope uses the role's abilities like the other scopes: `platform_admin` is `manage all`, `platform_support` is read-only plus impersonation
- `AbilityGuard` must come after `GqlAuthGuard` in the class-level chain: `@UseGuards(GqlAuthGuard, <Scope>ScopeGuard, AbilityGuard)`. A separate `@UseGuards(AbilityGuard)` under a scope decorator runs before authentication. `ability-guard-wiring.spec.ts` fails on a `@CheckAbility` without the guard and on a mis-ordered chain
- Starting impersonation and verifying its OTP need `impersonate User` in every scope; listing sessions needs `read AuditLog`. Changing tenant notification channels needs `update_config Institute`

### Student and admission reads

Student lists, direct lookup, counts, statistics, documents, academic history, and student subscriptions enforce the current CASL read policy. Enquiry/application lists, application lookup, admission statistics, and their subscriptions apply the same row restrictions before pagination or aggregation. Guardian lists and direct lookup enforce guardian row policies; linked-child counts, linked-student lists, and student-contact lookups apply the policy to the exact linked student. Linked-student fields retain the student field policy. Teacher section assignments and guardian links are loaded from the database for each ability build; client claims cannot widen access.

GraphQL field middleware masks fields on student, enquiry, and application responses, including mutation and subscription results. Restricted student fields are nullable. Sensitive values in application `formData` are removed recursively. Filters and sorting on restricted student fields are rejected to prevent inference from counts or ordering.

Identity numbers need the `identifiers` field of `Student`, Aadhaar and PAN also the `aadhaar` or `pan` field, checked on the student's row. `listStudentIdentifiers` refuses without the first and leaves out the types of the others; `setStudentIdentifier` and `removeStudentIdentifier` need them to read and to update ([students](features/students.md#identity-numbers)).

Default policies retain `institute_admin` and `admin_clerk` access. Principals retain Aadhaar/PAN access; income and medical information are masked. Nurses and counselors retain their medical grants; counselor notes require the `CounselorNotes` permission. Caste, religion, social category, BPL, minority and disability fields are visible only to `institute_admin`, `principal`, `vice_principal`, `admin_clerk` and `class_teacher` (own sections). Custom role and membership grants remain explicit policy overrides.

### Attendance section scope

Attendance reads and writes apply the caller's `Attendance` rules within the institute. `apps/api-gateway/src/institute/attendance/repositories/attendance-scope.ts` translates those rules into SQL against the section, session and entry. Session lists, session lookups, entries, session counts, date totals, absentee reports, daily breakdowns and student history apply this restriction before selecting or aggregating rows. When a section filter is omitted, the query still returns only authorized sections. A session in another section returns `ATTENDANCE_SESSION_NOT_FOUND`.

Opening, overriding, marking, bulk-marking and deleting attendance load the session and section from the database and check `ability.can(action, subject('Attendance', …))`. Marking also requires that the student already has an entry in that session or is enrolled in its section for that academic year. Opening a session rejects an academic year that does not own the section. It also seeds entries from the section's roster for the session's own academic year.

A write to a session dated before today checks a separate subject, `AttendanceOverride`, on the session's section: `update` to mark (with `overridePastDay: true`), `create` to open a session, `manage` to reassign or delete one. The class teacher's default role holds `create` and `update` for `$user.assignedSections`; only `manage all` (institute admin) passes `manage`. Without the rule the request fails with `ATTENDANCE_OVERRIDE_FORBIDDEN`.

The default `student` rule reads attendance where `studentId` equals `$user.membershipId`, because attendance entries store the student's membership ID. Migration `20261115145213_rov-268-student-attendance-identity` replaces the earlier `${user.id}` condition in existing default `student` roles.

`attendanceAbsenteesReport` accepts `standardId` so that a report for one standard excludes the caller's other authorized standards. Student lists evaluate section restrictions against enrolment in the requested `academicYearId`, or the active year when none is given.

The default `parent` role reads attendance only for linked children: `{ studentProfileId: { $in: '$user.linkedStudentIds' } }`. Guardian links are loaded from the database each time the ability is built. A parent without a linked child sees no attendance. Migration `20261115140242_rov-268-parent-attendance-scope` adds this condition to existing default `parent` roles and leaves custom roles unchanged. Apply it with `pnpm tilt trigger db-migrate` after approval for the target database. Then invalidate the affected `casl:role:{roleId}` Redis entries or wait for their five-minute TTL to expire.

`caslToSqlWhere(ability, action, subject, columns)` requires a Drizzle column for every CASL condition field. Use an `alias()` column when the predicate runs inside a correlated subquery. If a rule references an unmapped field, the predicate is `false`, which denies access instead of guessing an identifier. Build correlated predicates with Drizzle's `QueryBuilder` and `exists()`. Do not write SQL text with table or column names.

`attendanceSections(academicYearId)` returns the sections the server permits. The attendance and report pages build their standard and section selectors from this list. They preselect the only permitted section, discard URL values the list does not contain, and send no section-scoped request until the list loads. `attendanceCountsForDate` returns `sessionCount`, `studentCount` and per-status mark counts. When a section has several periods, each session counts as a separate mark.

### Frontend

- `AbilityProvider` hydrates CASL ability from login response
- `<Can I="create" a="Student">` for conditional rendering
- `useAbility()` hook for imperative checks
- `<RouteGuard action="read" subject="User">` for page-level access control

### Default Roles

| Scope     | Role                   | Abilities                                                                                                              |
| --------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| platform  | platform_admin         | manage all                                                                                                             |
| platform  | platform_support       | read all + impersonate (view-only sessions)                                                                            |
| reseller  | reseller_full_admin    | manage institutes, manage team, impersonate                                                                            |
| reseller  | reseller_support_admin | everything `reseller_viewer` has, read users, impersonate (view-only sessions), manage team members up to its own role |
| reseller  | reseller_viewer        | read institutes, institute groups, institute statistics, the billing dashboard, subscriptions and invoices             |
| institute | 22 default roles       | `DEFAULT_ROLE_ABILITIES` in `libs/shared/common-types/src/lib/common-types.ts`; the rules that bound them are below    |

Default institute roles:

- `institute_admin` manages everything in its institute except the institute's own lifecycle and institute groups.
- A class teacher reads the students and guardians of the sections they teach; a student reads their own record; a parent reads their linked children.
- Report cards: a student reads only their own published cards and a parent only their linked children's. `reportCardInstances`, `reportCardInstance` and `reportCardPdf` apply the caller's rules to the instance (`report-card-scope.ts`); another student's card answers `REPORT_CARD_NOT_FOUND`.
- Consent: a parent's rule covers only their linked children; `consentStatusForStudent` refuses another family's child with `FORBIDDEN`.
- Privacy notice (`PrivacyNotice`): only `institute_admin` publishes and reads the history (through `manage all`); every member reads the notice in force (`docs/features/consent-and-privacy.md`).
- Concerns about personal data (`Grievance`): `principal` and `institute_admin` read and answer every one; a member raises and reads their own without an ability, found by the token's membership. No grievance operation is open to an impersonation session.
- Erasure requests (`DataErasureRequest`): `principal` and `institute_admin` record, decide and follow every one but approve none they have a part in (`ERASURE_OWN_REQUEST`), `admin_clerk` records and follows them, a parent asks for and reads requests for linked children (`erasure-scope.ts`; another family's answers `ERASURE_REQUEST_NOT_FOUND`). Only whoever asked takes a request back. What is erased is set up with `update_config Institute`. No write is open to an impersonation session.
- `support_staff` reads no student data. Every role that reads students also reads standards and sections, which the student list filters by.
- Institute setup creates the default roles (`seedDefaultRoles`). The essential seed, which runs on every deploy, rewrites the abilities of every institute's existing default roles from the code (`refreshDefaultRoleAbilities`); it creates no role and leaves each role's navigation, which the institute may have changed. A role keeps its old abilities in the ability cache for up to five minutes.

### Platform and reseller system roles

- Platform roles (`platform_admin`, `platform_support`) are single global rows with fixed seed ids.
- Each reseller owns its own copy of the three reseller roles (`roles.reseller_id` = that reseller). `provisionResellerSystemRoles(tx, resellerId, actorId)` from `@roviq/database` creates or refreshes the copies; abilities come from `RESELLER_SYSTEM_ROLE_ABILITIES`. It runs in `adminCreateReseller` and `adminChangeResellerTier`. The essential seed keeps the built-in reseller's copies on fixed seed ids and rewrites the abilities of every reseller's existing copies (`refreshResellerSystemRoleAbilities`), so a changed ability list reaches every reseller on the next deploy; it creates no copy, so a reseller role added to the code reaches existing resellers only through a migration.
- `resellerInviteTeamMember` rejects a `roleId` that is not a live reseller-scope role of the caller's reseller. Deleting a reseller soft-deletes its roles.

### Reseller team (ROV-185)

A reseller's own staff are `reseller_memberships` rows. `ResellerTeamResolver` (`reseller/team/`) lists them and lets a team manager invite, change a role, deactivate and reactivate. All operations take the membership id.

- **Ability.** Subject `ResellerTeam`. `reseller_full_admin` and `reseller_support_admin` hold `manage`; `reseller_viewer` has no team access.
- **Rank rules**, in `libs/shared/common-types/src/lib/reseller-roles.ts` and enforced by `ResellerTeamService` from the caller's membership in the database, not from the token:
  - Roles rank `reseller_full_admin` > `reseller_support_admin` > `reseller_viewer`.
  - A caller may assign only roles at or below their own, and at or below the reseller's tier (`RESELLER_TIER_ROLE`). `resellerAssignableTeamRoles` returns that list.
  - A caller may change only members whose role is at or below their own, and never themselves. So a reseller always keeps the admin who is acting.
- **Invite** takes an email and a role. An existing account with that email (case-insensitive) is linked; otherwise a user is created with the email as Campilot ID and sent a temporary password. An address that belongs to a deleted account, to several accounts, or that is another account's Campilot ID is refused with `TEAM_MEMBER_EMAIL_UNAVAILABLE`, whatever the reason. `IdentityService.findOrCreateUserByEmail` holds this rule for both this resolver and `adminCreateReseller`.
- **Deactivate** sets `is_active = false`. The `reseller_memberships_revoke_sessions` trigger revokes the member's refresh tokens (`ADMIN_REVOKED`) and ends their reseller impersonation sessions; the user account and other memberships are untouched.
- **Tokens issued before a change.** A reseller access token carries `roleId` and lives 10 minutes. After a role change, deactivation or tier change the service writes `auth:reseller-member-access:<membershipId>`; `ResellerAccessGuard` then answers `UNAUTHENTICATED` to a token whose role differs (or to every token of a deactivated member). The client refreshes and gets the new role, or is signed out.
- **Tier change.** `adminChangeResellerTier` no longer puts every member on the tier's role. `resellerRoleAfterTierChange`: holders of the old tier's top role move to the new tier's top role; anyone still above the new tier is brought down to it; everyone else keeps their role.
- **Member detail.** `resellerGetTeamMember` returns `sessions` (live refresh tokens, with IP and device) only to the member themselves or to a caller who may manage them (`canManage`); others get `null`, so a support admin does not see a full admin's sessions. Recent activity comes from `resellerAuditLogs(filter: { userId })`.
- Tests: `reseller-roles.spec.ts`, `reseller-team.service.spec.ts`, `reseller-team.integration.spec.ts` (role caps, another reseller's member, stale tokens, tier change), `auth-invariants-db.integration.spec.ts` → "reseller member deactivation".
- Database guards: `chk_role_scope` rejects unknown scopes and wrong tenant/reseller combinations; role names are unique per platform (`roles_platform_name_key`) and per reseller (`roles_reseller_id_name_key`) among live rows. `refresh_tokens.membership_scope` and `impersonation_sessions.impersonator_scope` accept only `platform`, `reseller`, `institute`.
- `auth_events`: `roviq_app` and `roviq_reseller` hold the INSERT table privilege only; `roviq_admin` reads and inserts, and no role updates or deletes (see "Append-only" above).

### Reseller settings (ROV-186)

`ResellerSettingsResolver` (`reseller/settings/`) lets a reseller read and edit its own record. No operation takes a reseller id: the row is always the one in the token, and the repository runs as `roviq_reseller` with the caller's own context (`withReseller(db, user, …)`, no synthetic context).

- **Ability.** Subject `Reseller`. Only `reseller_full_admin` holds it (`read` and `update`); the portal shows the other roles only the Sessions tab of Settings. In reseller scope the subject can only ever mean the caller's own reseller.
- **What can change.** `resellerUpdateProfile`: name, registration number and state, contact, address. `resellerUpdateBranding`: primary and secondary colour, colour scheme (`ResellerBrandingTheme`), custom CSS. Slug, tier, status and custom domain have no input field, and the database refuses them too: `roviq_reseller` holds `UPDATE` on the settings columns only, and the `reseller_own_update` policy limits the row.
- **System reseller.** The built-in reseller edits everything except its name (`SYSTEM_RESELLER_PROTECTED`).
- **Concurrency.** Both mutations take `version`; a mismatch answers `CONCURRENT_MODIFICATION`.
- **Branding merge.** `resellers.branding` is one JSONB (`ResellerBranding`). The reseller's mutation writes only its four keys; `adminUpdateReseller` keeps `theme` and `customCss`. A key sent as `null` is removed.
- **Custom CSS.** At most 20,000 characters, and refused if it contains a backslash, `<`, `@import`, `url(`, `image(`, `image-set(`, `expression(` or `javascript:` (`findForbiddenCustomCss` in `@roviq/common-types`, shared by the DTO and the form). The rule keeps a stylesheet from loading anything from another server or leaving its `<style>` element. The stylesheet is **stored but not applied to any portal yet** (Auth PRD §23.3); the settings page previews it inside an `<iframe sandbox>`. Whoever applies it to a real page must review the rule again for that context.
- **Logo and favicon.** Uploaded files, not URLs: `resellers.logo_file_id` and `favicon_file_id` point at `files` (purposes `RESELLER_LOGO`, `RESELLER_FAVICON`; public, owned by the reseller, stored under `resellers/{resellerId}/…`). The portal asks `resellerRequestFileUpload` for an upload URL, then passes the id as `logoFileId` / `faviconFileId` to `resellerUpdateBranding`, which verifies the upload and makes the file `READY` in the same transaction that saves the reseller; the replaced file is deleted there too. `null` removes an image, leaving the field out keeps it. A reseller writes only files it owns itself (`files_reseller_insert` / `files_reseller_update`, `reseller_id` = own and no `tenant_id`); its institutes' files stay read-only. `FileService.requestUpload` refuses a reseller purpose from an institute and an institute purpose from a reseller. The platform reads both images on `AdminResellerModel.logo` / `favicon` and can no longer type a logo URL.
- **Not built yet.** Applying the branding to a portal, and custom domain, which is a read-only placeholder (Auth PRD §23.3–4).
- Each change emits `RESELLER.updated`, so the platform's reseller pages refresh.
- Tests: `reseller-branding.spec.ts`, `reseller-settings.service.spec.ts`, `reseller-settings.integration.spec.ts`, `auth-invariants-db.integration.spec.ts` → "reseller self-service profile", `reseller-settings.api-e2e.spec.ts`.

## Account language

`users.preferred_locale` is nullable and constrained to `en` or `hi`. `myPreferredLocale` and `updateMyPreferredLocale(input)` use the authenticated user ID in all three scopes; clients cannot target another account. Impersonated sessions may read but cannot save account preferences. Existing `users` RLS remains enabled: runtime roles can read; writes use the auth repository's existing admin wrapper.

The auth context fetches the preference on account restoration/login. Saved language takes precedence after authentication (ROV-52 product decision); without a saved language, browser languages are matched in order, then English is used. Each account applies this once per document load and preserves the path, query and fragment. Locale navigation can remount providers without reapplying the saved language; a full refresh applies it again. The account settings and the topbar selector both save it and switch the page in place ([Switching the language in place](frontend.md#roviqi18n)); under impersonation the topbar selector switches until the next refresh and saves nothing. Selecting "Use browser language" clears the account preference. Failed loads leave authentication usable and expose retry in account settings; failed saves retain the previous value.

## Form help mode

`users.form_help_mode` (`FormHelpMode`: `ICON_AND_HINT`, the default, or `ICON_ONLY`) says whether forms show a one-sentence hint under labels besides the ⓘ button. `myFormHelpMode` and `updateMyFormHelpMode(mode)` use the authenticated user ID in all three scopes and take no id. Only the owner reads the value: the column is not in the column grants of `roviq_app` and `roviq_reseller` and is not on `users_live`; the repository reads it from `users` through the admin wrapper. While impersonating, `myFormHelpMode` returns the default and `updateMyFormHelpMode` answers `FORBIDDEN`. The web side is `DisplaySettingsProvider` (`docs/frontend.md` → "Common components"). Tests: `form-help-mode.integration.spec.ts`, `auth.service.spec.ts` → "form help mode".
