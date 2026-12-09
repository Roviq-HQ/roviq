# Feature gate

A plan can sell parts of the product separately (#635). The basic part of every feature is open to
every institute. A part sold on top has a **feature key**. An institute can use that part only when
its plan lists the key. The server enforces the key, and the web app shows a locked screen in place
of the part.

## Feature keys

The catalogue is `FEATURE_KEYS` in `libs/shared/common-types/src/lib/features.ts`. A key is
`feature` or `feature.part`, in lower snake case. Once a plan has been sold with a key, the key is
never renamed.

| Key                        | What it opens                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `examination.report_cards` | Report cards: templates, generating, publishing, the PDFs, and the students' and guardians' own cards. Exams and marks stay open |

A plan stores its keys in `entitlements.features`. `resolveFeatures()` in the same file works out
which keys an institute has. It starts from the plan's keys and adds the keys of the institute's
add-ons and its granting overrides. It then removes the keys of revoking overrides. It also drops
two kinds of key:

- a key the catalogue does not have;
- a `feature.part` whose `feature` is itself a key the institute lacks.

## Server

- **Mark the operation.** Put `@RequiresFeature('<key>')` from `@roviq/entitlements` on the
  handler, or on the resolver class. Place `FeatureGuard` after the auth and scope guards and
  before `AbilityGuard`:
  `@UseGuards(GqlAuthGuard, InstituteScopeGuard, FeatureGuard, AbilityGuard)`. The module imports
  `EntitlementModule`.
- **Where the institute comes from.** The guard reads the institute from the token, never from an
  argument.
- **The refusal.** An institute without the key gets `FEATURE_NOT_AVAILABLE`, with
  `extensions.feature` set to the key. The refusal comes before the ability check, so the answer is
  the same for every role.
- **Code that is not a resolver.** It calls `EntitlementService.hasFeature()` or
  `assertFeature()`.
- **The cache.** `EntitlementService` keeps an institute's plan limits and keys in Redis under
  `entitlements:<tenantId>` for five minutes. `EntitlementCacheConsumer` drops the cached value when
  a subscription changes status (`BILLING.subscription.status_changed`) and when a plan's
  entitlements change (`BILLING.plan.entitlements_changed`, one event per institute on the plan).
  A change therefore reaches the institute on its next request.
- **Without Enterprise Edition** (`ROVIQ_EE` not `true`), every institute has every key.
- **The coverage check.** `apps/api-gateway/src/__tests__/feature-coverage.spec.ts` fails in two
  cases: a catalogue key that no `@RequiresFeature` uses, because it sells nothing; and a seeded
  plan that lists a key the catalogue lacks, because it grants nothing.

The institute scope offers two queries. Neither needs an ability:

- `myFeatures` returns the keys the signed-in institute has.
- `featureOffer(feature)` returns what the institute's reseller asks for a key: price, interval and
  trial days. It returns null while resellers have no way to offer a single key.

## Web app

| Piece                              | Use                                                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FeaturesProvider`, `useFeature()` | Load `myFeatures` for the institute portal. `useFeature(key)` is `loading`, `on` or `off`                                                                          |
| `<FeatureGate feature fallback>`   | Renders its children only when the institute has the key, so a locked institute sends none of their requests                                                       |
| `<FeatureLocked feature>`          | The screen of a locked part: what it is, that saved data is kept, and one next step (open Billing, or ask the institute admin when the member cannot read Billing) |
| `NavItem.feature`                  | Draws a lock beside a sidebar entry of a locked part. The entry still opens and shows the locked screen                                                            |

The provider reads `myFeatures` again in three cases:

- when the window gets focus;
- after a subscription status event, for a member who can read the subscription;
- after any request the server refused with `FEATURE_NOT_AVAILABLE`, which the Apollo client
  reports through `onFeatureUnavailable()`.

If the read fails, the web app opens every key; the server still refuses.

A reseller ticks a plan's keys under "Paid features" in the plan form. The institute's Billing page
lists the keys the institute has.

## Adding a key

1. Add the key to `FEATURE_KEYS`, and its name and description to
   `apps/web/messages/{en,hi}/features.json` under `catalogue`.
2. Mark every operation of the part with `@RequiresFeature`, including the ones that serve the
   part to students and guardians.
3. Wrap each page of the part in `<FeatureGate fallback={<FeatureLocked …/>}>`, every control of
   the part on other pages in `<FeatureGate>`, and set `feature` on its sidebar entries.
4. Sell the key in a seeded plan (`ee/libs/database/src/seed/billing.ts`). Give the institutes of
   the integration specs that use the part a plan with the key (`subscribeToPlanWith()` in
   `apps/api-gateway/src/__tests__/feature-plan.fixture.ts`).
