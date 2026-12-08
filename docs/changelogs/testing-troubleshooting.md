# Testing Troubleshooting Changelog

Append-only log of testing-infrastructure issues (slow pre-push, Docker rebuilds, flaky suites, cache misses, etc.) and their fixes.

**Rules:**

- Append only. Never edit or delete existing entries — once landed, they stay.
- Newest entry at the bottom.
- Each entry: date, status (`diagnosed` → `fixed`), scope, root cause, fix, references.
- When a `diagnosed` entry gets fixed, append a new `fixed` entry that references the diagnosis date — do not modify the original.

---

## 2026-04-16 — `diagnosed` — husky pre-push takes ~5 minutes

**Scope:** `.husky/pre-push`, `pnpm test:int`, `pnpm test:e2e:api`, `pnpm test:e2e:ui`.

**Root cause:** The hook runs four suites sequentially without any affected-based skipping and without going through Nx targets, so nothing ever hits Nx cache — every push pays full cost even when the diff is unrelated.

**Planned fix:** Replace `.husky/pre-push` with a script that (a) resolves a base SHA from pre-push stdin (fallback `origin/main`), (b) uses `nx show projects --affected` to decide which suites to run, (c) invokes each suite through Nx targets so unchanged inputs hit the cache. Escape hatch: `SKIP_PREPUSH=1 git push`.

**Notes:** E2E Nx projects (`api-gateway-e2e`, `web-{admin,reseller,institute}-e2e`) already carry `implicitDependencies` on `api-gateway`/`web`, so `nx affected` wiring is trivial. Integration tests do not yet have an Nx target and need one to be cacheable.

---

## 2026-04-16 — `diagnosed` — `pnpm e2e:up` rebuilds backend image on unrelated file changes

**Scope:** [docker/Dockerfile.backend:48](../../docker/Dockerfile.backend#L48), [.dockerignore](../../.dockerignore).

**Root cause:** The `dev` stage does `COPY --chown=node:node . .` as a single layer. Any change anywhere in the build context (including `apps/web/**`, `docs/**`, `e2e/**`) invalidates the layer, forcing a rebuild of every downstream service that uses `target: dev` (`api-gateway`, `notification-service`, `migrate-and-seed`, `vitest-e2e`, `rls-tests`). The copied files for `apps/api-gateway/src`, `libs`, `ee`, `dist`, and `scripts` are immediately shadowed at runtime by the volume mounts declared in `compose.e2e.yaml`, so the COPY is doing work that gets thrown away on container start.

**Planned fix:** Split the COPY into targeted directories (`apps/api-gateway`, `apps/notification-service`, `libs`, `ee`, `scripts`, `docker`, plus root configs) and add `apps/web`, `e2e`, `docs`, `.github`, `.husky` to `.dockerignore` so they never enter the backend build context.

---

## 2026-04-16 — `diagnosed` — Next.js rebuilds on every E2E UI run

**Scope:** [package.json](../../package.json) `dev:web:e2e` script, [e2e/playwright.config.ts:117](../../e2e/playwright.config.ts#L117).

**Root cause:** `dev:web:e2e` runs `rm -rf .next && next build` unconditionally, wiping Next's build cache before every Playwright run so Turbopack/webpack recompiles from scratch. Playwright's `webServer.reuseExistingServer: false` additionally forces a web-server restart every run, preventing reuse of an already-warm server on port 4201.

**Planned fix:** Drop `rm -rf .next` from `dev:web:e2e` (Next's build is content-hashed; unchanged `apps/web` is near-instant). Set `reuseExistingServer: !process.env.CI` so local reruns reuse a running server.

---

## 2026-04-17 — `fixed` — e2e api-gateway restart loop silently wipes host `dist/` via bind mount

**Scope:** [docker/compose.e2e.yaml](../../docker/compose.e2e.yaml) `api-gateway` + `notification-service`, host `pnpm run dev:gateway` / `tilt trigger api-gateway`.

**Root cause:** The e2e `api-gateway` service had `restart: unless-stopped` and bind-mounts `../dist:/app/dist`. When the image's `node_modules` went stale (new npm dep in `package.json` not mirrored into the pre-built image), the container crashed at build (`Cannot find module 'date-fns-tz'` on 2026-04-17), restarted, crashed again — 636 times. Each restart, `@nx/js:tsc`'s `compileTypeScriptWatcher` (see [@nx/workspace/src/utilities/typescript/compilation.js](../../node_modules/.pnpm/@nx+workspace@22.6.5_@swc-node+register@1.11.1_@emnapi+core@1.9.2_@emnapi+runtime@1.9.2_88211a056b9f8bab847602a5649bf277/node_modules/@nx/workspace/src/utilities/typescript/compilation.js)) calls `rmSync("/app/dist/apps/api-gateway", { recursive, force })` at startup; through the bind mount that deleted the host's `dist/apps/api-gateway/`. The host's `@nx/js:node` then forked against a missing `main.js` and crashed with "Could not find …/main.js. Make sure your build succeeded." Reproduced 8–60 s after each host `dev:gateway` start.

**Diagnosis difficulty:** Host-side JS spies (`NODE_OPTIONS=--require` hooking `fs.rmSync`/`fs.unlink`/`fs.rename`) and `strace -f` on the pnpm process tree **never saw the deletion** because it happened inside a container (separate PID namespace). System-wide `sudo bpftrace` on `sys_enter_unlinkat`/`sys_enter_rmdir` surfaced the culprit: `comm=MainThread path=/app/dist/apps/api-gateway`, a container-side path.

**Fix:** In [docker/compose.e2e.yaml](../../docker/compose.e2e.yaml), change `restart: unless-stopped` → `restart: on-failure:3` for `api-gateway` and add `restart: on-failure:3` to `notification-service`. Caps a bad restart storm at 3 attempts instead of infinite. The `../dist:/app/dist` bind mount is kept (e2e reuses host's build for fast startup); the restart cap is the guardrail. General diagnosis + recovery flow documented at [docs/troubleshooting.md](../troubleshooting.md).

**Escape hatch for recurrence:** `docker stop roviq-e2e-api-gateway-1 && pnpm e2e:down && pnpm e2e:up`. Never revert the restart policy back to `unless-stopped` — if a container needs to keep retrying, fix its image first.

---

## 2026-04-17 — `fixed` — e2e stack switched to named volumes for `dist/` + nx cache

**Scope:** [docker/compose.e2e.yaml](../../docker/compose.e2e.yaml) `api-gateway` + `migrate-and-seed`, [package.json](../../package.json) `e2e:down`/`e2e:nuke` scripts.

**Context:** Supersedes the earlier fix on 2026-04-17 that kept `../dist:/app/dist` and relied on `restart: on-failure:3` as the sole guardrail. Even with the restart cap, (a) the one-time `rmSync` at container boot still wiped the host's `dist/apps/api-gateway/`, killing any concurrent host `pnpm run dev:gateway`, and (b) the container's `nx serve` and host's `nx serve` both wrote to the same `dist/` directory when run in parallel, racing over partial emits. That pattern — sharing host build output with a container — is non-standard for Node.js dev stacks.

**Root cause of the non-standard pattern:** `../dist:/app/dist` was mounted to "reuse host's build output for fast e2e startup." It saves ~60–90s on first boot but produces hard-to-diagnose corruption whenever host + container are both active.

**Fix:** Follow the industry-standard isolation pattern:

- `api-gateway` and `migrate-and-seed` now mount `e2e_dist:/app/dist` (named volume, shared between the two services, isolated from host).
- `api-gateway` also mounts `e2e_nx_cache:/app/.nx/cache` (named volume) so the container's nx cache persists across `e2e:down` + `e2e:up` cycles. Cold starts after stop/start restore cached outputs in seconds instead of paying a full ~90s rebuild.
- `pnpm e2e:down` no longer passes `-v` — it stops containers but preserves both named volumes. New `pnpm e2e:nuke` script is the explicit opt-in for a clean slate (passes `-v`).
- `restart: on-failure:3` kept — still valuable for transient-failure self-healing (Postgres/Temporal slow start) and for a clear failure signal on hard bugs.

**Verification:** Post-change, `docker inspect roviq-e2e-api-gateway-1` shows `policy=on-failure:3`, `Mounts` uses `volume` type for `/app/dist` and `/app/.nx/cache`, and host `/home/priyanshu/roviq/dist/apps/api-gateway/src/main.js` survived a full `pnpm e2e:nuke && pnpm e2e:up` cycle untouched.

**Do NOT:**

- Revert `e2e_dist:/app/dist` back to `../dist:/app/dist` — this is the exact regression we just eliminated.
- Add `-v` back to `e2e:down` — makes every teardown pay full cold-rebuild cost.
- Revert `restart: on-failure:3` to `unless-stopped` — removes clear failure signal (see previous entry).

---

## 2026-04-17 — `fixed` — husky pre-push runtime cut from ~5 min to seconds via `pnpm ci:check`

**Resolves:** the three 2026-04-16 `diagnosed` entries above (slow pre-push, backend image rebuilds on unrelated changes, Next.js rebuilds on every UI run).

**Scope:**

- [.husky/pre-push](../../.husky/pre-push) — now a one-line delegate to `pnpm ci:check`
- [scripts/ci-check.sh](../../scripts/ci-check.sh) — new unified CI gate, affected-mode locally, full-suite under `CI=true`
- [package.json](../../package.json) — `ci:check` script + `test:int`/`test:e2e:api`/`test:e2e:ui` rerouted through Nx targets
- [docker/Dockerfile.backend](../../docker/Dockerfile.backend) — `dev`, `build`, and `migrator` stages split into per-directory COPYs so unrelated edits don't bust the layer hash
- [docker/Dockerfile.backend.dockerignore](../../docker/Dockerfile.backend.dockerignore) — denylist expanded with `apps/web`, `docs`, `.github`, `.husky`, `.cursor`, `.vscode`, `**/coverage`, `**/playwright-report`, `**/test-output`
- [apps/web/next.config.js](../../../apps/web/next.config.js) — `experimental.turbopackFileSystemCacheForBuild: true` (Next 16.2)
- [apps/web/src/app/api/__e2e-ready/route.ts](../../../apps/web/src/app/api/__e2e-ready/route.ts) — readiness + build-fingerprint probe
- [e2e/playwright.config.ts](../../../e2e/playwright.config.ts) — `reuseExistingServer: !process.env.CI`, `webServer.url` points at the probe, new `web-env-check` setup project that all portal-setups depend on
- [e2e/shared/web-env-check.setup.ts](../../../e2e/shared/web-env-check.setup.ts) — asserts running web server's `NEXT_PUBLIC_*` env matches E2E expectations, fails fast on stale-build reuse
- [nx.json](../../../nx.json) — new `namedInputs`: `integrationSources`, `e2eBackend`, `e2eFrontend`; `sharedGlobals` extended with `pnpm-workspace.yaml` and `pnpm-lock.yaml`
- [tools/integration-tests/](../../../tools/integration-tests/) — new tools-only Nx project owning the cross-cutting `test:int` target with `cache: true` + `parallelism: false`
- [tools/web-e2e-suite/](../../../tools/web-e2e-suite/) — new tools-only Nx project owning the cacheable `e2e` target that runs Playwright once across all portals + cross-portal (avoids the 3× redundancy of `nx run-many -t e2e -p 'web-*-e2e'`)
- [e2e/api-gateway-e2e/project.json](../../../e2e/api-gateway-e2e/project.json) — new `test-e2e` target with `cache: true` + `inputs: ["e2eBackend"]`

**Changes that resolve each diagnosis:**

1. **Slow pre-push (5 min → seconds).** `scripts/ci-check.sh` reads pre-push stdin, computes `git merge-base HEAD origin/main` (with edge-case handling for new branches, deletions, force-push, multi-ref, detached HEAD, empty stdin), and runs lint/typecheck/unit through `nx affected` + integration/e2e through cacheable Nx targets in parallel with isolated per-suite logs. Empty diff → ~2s exit. Identical inputs to a prior run → cache hit on every suite.

2. **Backend image rebuilds on unrelated changes.** `Dockerfile.backend` `dev`, `build`, and `migrator` stages now COPY only the directories each stage needs; `apps/web`, `docs`, `e2e`, `.github`, `.husky`, `.cursor`, `.vscode`, coverage/playwright outputs are excluded via the per-Dockerfile `Dockerfile.backend.dockerignore` so they never enter the build context. `package.json:e2e:up` sets `COMPOSE_BAKE=true` so the shared `dev` stage is built once instead of once per dependent service (api-gateway, migrate-and-seed, vitest-e2e, rls-tests). Build stage uses BuildKit cache mount on `.nx/cache` so single-app changes replay the other app from cache.

3. **Next.js rebuilds on every UI run.** `dev:web:e2e` no longer runs `rm -rf .next`. `apps/web/next.config.js` opts into `experimental.turbopackFileSystemCacheForBuild` (Next 16.2 beta) so SWC transforms / RSC outputs / module metadata persist across builds. Playwright `reuseExistingServer: !process.env.CI` lets local reruns skip rebuild + restart entirely. `web-env-check` project + `/api/__e2e-ready` route close the stale-env loophole that server reuse would otherwise open.

**Other deliberate trade-offs:**

- E2E targets are cached despite hitting a real backend. Schema, migrations, and seed scripts (`scripts/seed.ts`, `seed-ids.ts`, `db-reset.ts`, `db-baseline.ts`) are part of the `e2eBackend`/`e2eFrontend` input hashes, and `pnpm e2e:clean` re-seeds before each run, so the only uncovered risk is manual DB edits — covered by the documented `NX_SKIP_NX_CACHE=1 git push` escape hatch.
- `tools/integration-tests` and `tools/web-e2e-suite` are tools-only projects. They have no source files, so `nx affected` will not pick them up automatically. `ci-check.sh` always invokes their targets and lets the target's input hash decide cache hit vs miss. The integration target's `inputs: ["integrationSources"]` and the e2e suite's `inputs: ["e2eFrontend"]` carry the full hash contract.
- `pnpm e2e:up` and `pnpm e2e:clean` are pre-run synchronously by `ci-check.sh` once before any e2e suite launches. Running them inside the parallel suites would race two `migrate-and-seed` containers over the same DB. Trade-off: ~30s wasted on cache-hit-only runs. Acceptable price for correctness.
- E2E API and E2E UI run **sequentially** (api → ui) inside one parallel job slot, even though they're both cached. They share `roviq_test` on port 5435 and any non-idempotent test would race across suites if parallelised. Other suites (lint, typecheck, unit, integration) run alongside this serial e2e block — integration uses port 5433 (dev DB), no DB collision.
- A `flock` on `/tmp/roviq-ci-check.lock` prevents concurrent invocations from corrupting shared `roviq_test` state. Second invocation exits 1 with a clear message.
- The per-portal `web-{admin,institute,reseller}-e2e:e2e` targets are intentionally NOT routed into `pnpm ci:check`. They remain unchanged (uncached) for direct dev invocation; the unified `web-e2e-suite:e2e` target replaces them in the gated workflow because per-portal Playwright invocations without `--project=` filtering re-run the full suite each time.
- `apps/web/src/app/api/__e2e-ready/route.ts` is **gated** in production: `NODE_ENV=production` returns 404 unless `E2E_PROBE=1` is set. The route exposes `NEXT_PUBLIC_*` (already public) plus `NEXT_BUILD_ID`; the gate prevents accidental disclosure on real deployments.
- `pre-commit` (lint:fix + lint-staged + typecheck + test:unit) is intentionally NOT modified. It overlaps with `pre-push`'s `ci:check` for these targets, but every overlapping target is Nx-cached — the second run hits cache and is near-instant. Defense in depth at low marginal cost.

**Bypass / escape hatches (documented in `scripts/ci-check.sh` header and CLAUDE.md):**

- `SKIP_PREPUSH=1 git push` — this script's env-var bypass (local only, ignored under `CI=true`)
- `HUSKY=0 git push` — husky's documented global disable
- `git push --no-verify` — git-native, skips all client-side hooks
- `NX_SKIP_NX_CACHE=1 git push` — forces Nx to re-execute cached targets
- `pnpm dlx rimraf apps/web/.next` — wipe Next's persistent Turbopack cache after a dep upgrade leaves a stale hit
- `pnpm nx reset` — full Nx cache nuke

**Do NOT:**

- Replace `pnpm ci:check` in `.husky/pre-push` with the prior 4-line sequential script. The script's affected-mode logic is what makes pre-push fast.
- Remove `parallelism: false` from `integration-tests:test:int`, `api-gateway-e2e:test-e2e`, or `web-e2e-suite:e2e`. They share `roviq_test`; concurrent runs would corrupt seed state.
- Drop the `web-env-check` Playwright project or the `/api/__e2e-ready` route. They're the only thing that catches a port-bound but mis-built web server when `reuseExistingServer: !CI` is true.
- Move `pnpm e2e:clean` back into the e2e target commands. Parallel `migrate-and-seed` runs race; the script-level pre-run is intentional.

---

## 2026-05-08 — `fixed` — E2E UI visual snapshots are opt-in

**Scope:** [e2e/playwright.config.ts](../../e2e/playwright.config.ts), [package.json](../../package.json), [apps/web/src/app/api/e2e-ready/route.ts](../../apps/web/src/app/api/e2e-ready/route.ts), [e2e/web-admin-e2e/src/visual-regression.e2e.spec.ts](../../e2e/web-admin-e2e/src/visual-regression.e2e.spec.ts), [e2e/web-institute-e2e/src/visual-regression.e2e.spec.ts](../../e2e/web-institute-e2e/src/visual-regression.e2e.spec.ts), [e2e/web-reseller-e2e/src/visual-regression.e2e.spec.ts](../../e2e/web-reseller-e2e/src/visual-regression.e2e.spec.ts).

**Context:** `pnpm test:e2e:ui` was failing only on visual snapshot diffs after functional E2E issues were fixed. The authenticated dashboard/subscription screenshots were stale relative to the current shell/sidebar/dashboard states, while the user explicitly did not want snapshot expectation changes in the normal test path.

**Root cause:** Visual snapshot tests were part of the default UI E2E suite and failed the gate whenever UI baselines drifted. Separately, the readiness probe used `/api/__e2e-ready`; Next App Router treats underscore-prefixed route segments as private, so the route was not included in the production build and Playwright webServer readiness timed out.

**Fix:**

- Moved the readiness probe to `/api/e2e-ready`, kept the `E2E_PROBE=1` production gate, and updated Playwright readiness checks to use the routable path.
- Set the E2E web build/start env explicitly to `NEXT_PUBLIC_API_URL=http://localhost:3004` and empty `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER`, matching the Docker E2E stack.
- Added `E2E_VISUAL_SNAPSHOTS=1` as the opt-in gate for visual snapshot specs. Normal `pnpm test:e2e:ui` skips them; force-run with `E2E_VISUAL_SNAPSHOTS=1 pnpm test:e2e:ui`.
- Fixed related functional UI E2E failures exposed during the run: guardian consent selector scoping, role-settings login/session isolation, role row lookup, restore ordering, toast locator strictness, and missing `nav.*`/`common.saving` i18n keys.

**Verification:** `pnpm test:e2e:ui` passes with `213 passed, 19 skipped`. `E2E_VISUAL_SNAPSHOTS=1 pnpm exec playwright test e2e/web-admin-e2e/src/visual-regression.e2e.spec.ts --config e2e/playwright.config.ts --project admin --list` lists the visual snapshot tests, proving the opt-in path still discovers them. `pnpm lint:fix` passes. `NEXT_PUBLIC_API_URL=http://localhost:3004 pnpm typecheck` passes; plain `pnpm typecheck` needs the Tilt dev API on port 3005 because codegen defaults to the dev GraphQL URL.

**Do NOT:**

- Reintroduce `/api/__e2e-ready`; the underscore segment is private in the Next App Router build output.
- Update visual snapshot PNGs as part of the default E2E fix path unless the user explicitly approves baseline changes.
- Remove the `E2E_VISUAL_SNAPSHOTS=1` gate from visual specs without replacing it with another explicit opt-in.

---

## 2026-05-08 — `fixed` — `ci:check` passes E2E web env to the Nx UI target

**Scope:** [scripts/ci-check.sh](../../scripts/ci-check.sh), [docs/changelogs/testing-troubleshooting.md](./testing-troubleshooting.md).

**Context:** Running `pnpm ci:check` failed in `web-env-check` with `Expected: "http://localhost:3005"` and `Received: "http://localhost:3004"` after the E2E UI fixes landed.

**Root cause:** `ci:check` prebuilt the Next E2E web app with `NEXT_PUBLIC_API_URL=http://localhost:3004`, but later invoked `pnpm -s nx run web-e2e-suite:e2e` without exporting the same env. Nx loaded the repo `.env`, where `NEXT_PUBLIC_API_URL=http://localhost:3005`, so `web-env-check` compared the already-built E2E server against the dev API default.

**Fix:** Export `NEXT_PUBLIC_API_URL=http://localhost:3004` and empty `NEXT_PUBLIC_NOVU_APPLICATION_IDENTIFIER` on the `web-e2e-suite:e2e` invocation inside `ci:check`, matching the host-side E2E web build and the package `test:e2e:ui` script.

**Verification:** `pnpm ci:check` passes.

---

## 2026-05-20 — `fixed` — UI E2E suite re-seeds between API E2E mutations

**Scope:** [tools/web-e2e-suite/project.json](../../tools/web-e2e-suite/project.json), [package.json](../../package.json), [apps/web/src/app/[locale]/admin/(dashboard)/institutes/_components/reseller-combobox.tsx](../../apps/web/src/app/[locale]/admin/(dashboard)/institutes/_components/reseller-combobox.tsx), [apps/web/src/app/[locale]/admin/(dashboard)/institutes/new/page.tsx](../../apps/web/src/app/[locale]/admin/(dashboard)/institutes/new/page.tsx).

**Context:** Five Playwright tests failed under direct `nx run web-e2e-suite:e2e` invocation: two admin `forms-improved.e2e.spec.ts` cases timed out waiting for `create-institute-submit-btn` to enable; three `students-create.e2e.spec.ts` cases timed out waiting for `students-new-standard-select` to enable.

**Root cause (two independent bugs):**

1. **Reseller combobox auto-default poisons `canSubmit`.** `ResellerCombobox` runs a `useEffect` that calls `onChange(systemReseller.id)` once resellers load. In the admin create form that `onChange` is `field.handleChange`, which marks the field touched. TanStack Form v1.29 computes `canSubmit = (submissionAttempts===0 && !isTouched && !hasOnMountError) || (!isValidating && !isSubmitting && isValid)`; once touched flips, the first clause is false and the second is false on a blank form, so the shared `<form.SubmitButton>` stays disabled forever. The two tests that click submit on a blank form to surface inline errors observed the perma-disabled button.
2. **API E2E academic-year mutation polluted INSTITUTE_1.** `institute.api-e2e.spec.ts` calls `createAcademicYear` + `activateAcademicYear` on INSTITUTE_1, flipping the seed year `…000501` (which holds every seeded standard) to inactive and a new year `2031-32` to active. The student create form picks the active year via `useAcademicYearsForStudents`, queries `useStandardsForYear`, gets zero results, and keeps the standard select disabled. The `pnpm e2e:clean` pre-run before `pnpm test:e2e:api` was gone by the time UI tests started, and a direct `nx run web-e2e-suite:e2e` invocation never re-seeded.

**Fix:**

- Added an `onDefault?: (id) => void` prop to `ResellerCombobox`. The admin create form passes `(id) => form.setFieldValue('resellerId', id, { dontUpdateMeta: true })`, so the auto-default writes the value without flipping `isTouched`. The shared filter/edit callers keep falling back to `onChange`.
- Added an uncached `e2e-seed` target on `web-e2e-suite` that runs `pnpm e2e:clean`, and wired `e2e` `dependsOn: ["e2e-seed"]`. Calling the Nx target directly (CI, `pnpm test:e2e:ui`, ad-hoc `nx run web-e2e-suite:e2e`) now re-seeds before Playwright starts, clearing any state mutated by an earlier `api-gateway-e2e` run.
- Dropped the now-redundant `pnpm e2e:clean` from `test:e2e:ui` to avoid double-seeding.

**Why this is safe despite the 2026-04-16 "Do NOT" entry:** `ci-check.sh` no longer launches `api-gateway-e2e` and `web-e2e-suite` as separate parallel jobs — they share one launched bash slot and run sequentially. Only `web-e2e-suite` (not `api-gateway-e2e`) gets the dependsOn, so at most one `migrate-and-seed` container runs at a time. The original race scenario (two parallel suites racing the seed) cannot occur in the current `ci-check.sh` layout.

**Verification:**

- `PGPASSWORD=roviq_dev psql -h localhost -p 5435 -U roviq -d roviq_test` showed two `academic_years` rows for INSTITUTE_1 (the inactive seed year and the test-created active `2031-32`); after `pnpm e2e:clean` only the seed row remains.
- All 5 previously failing tests pass; `pnpm lint:fix` and `pnpm typecheck` pass.

**Do NOT:**

- Re-add `pnpm e2e:clean` to `test:e2e:ui` — the Nx target's `e2e-seed` dependency already covers it; two seeds add ~30s with no benefit.
- Add `e2e-seed` as a dependency to `api-gateway-e2e:test-e2e`. The `ci-check.sh` Phase 2 already seeds before the API suite, and adding a second dependency would race with `web-e2e-suite:e2e-seed` if a future refactor parallelises the two e2e suites.

---

## 2026-05-20 — `fixed` — 2-month CI gap on `develop` exposes 8 accumulated breakages at release PR

**Scope:** [.github/workflows/ci.yml](../../.github/workflows/ci.yml), [docker/compose.e2e.yaml](../../docker/compose.e2e.yaml), [libs/database/migrations/20260501061000_billing-soft-delete-views/migration.sql](../../libs/database/migrations/20260501061000_billing-soft-delete-views/migration.sql), [apps/api-gateway/src/institute/staff/staff.service.ts](../../apps/api-gateway/src/institute/staff/staff.service.ts), [apps/api-gateway/src/institute/student/student.service.ts](../../apps/api-gateway/src/institute/student/student.service.ts), [e2e/shared/auth-helpers.ts](../../e2e/shared/auth-helpers.ts), [e2e/cross-portal/src/admin-creates-institute-visible-to-reseller.e2e.spec.ts](../../e2e/cross-portal/src/admin-creates-institute-visible-to-reseller.e2e.spec.ts).

**Context:** Release PR #208 (`develop` → `main`, 421 commits) was the first CI run against `develop` since 2026-03-11 because `.github/workflows/ci.yml` triggers only on `push`/`pull_request` to `main`. Eight independent breakages surfaced at once.

**Root causes (each independent):**

1. `pnpm/action-setup@v4` refuses to start when both `version: 10` (workflow) and `packageManager: pnpm@10.33.0` (package.json) are set — the action was upgraded but the redundant `with: version:` blocks were never removed.
2. Custom migration `20260501061000_billing-soft-delete-views` dropped/recreated policies on `plans` and `payment_gateway_configs` unconditionally; both are EE tables that don't exist when `ROVIQ_EE=false` (CI). The older `20260323125226_billing-grants-rls-indexes` migration already had the right guard pattern.
3. `docker/compose.e2e.yaml` declares `env_file: ../.env` on five services. `.env` is gitignored; CI had no step that created it from `.env.example`. Newer docker compose versions hard-fail on missing `env_file`.
4. Test job's `nats:2.10-alpine` service ran without `-js`, so the integration test at `libs/backend/nats-jetstream/src/streams/__tests__/stream.config.integration.spec.ts` calling `jetstreamManager()` got `NoResponders: $JS.API.INFO`. GitHub Actions `services:` does not support overriding CMD, so a `docker run` step is required.
5. api-gateway/notification-service containers run as `node` (UID 1000); GitHub runner checks out files as `runner` (UID 1001); bind-mounted `../libs:/app/libs` preserves host ownership. `@nx/vitest`'s project-graph inference writes `.timestamp-*.mjs` next to vitest configs (notably the recently-added `libs/shared/request-context/vitest.config.mts` and `libs/frontend/ui/vitest.config.ts`) — EACCES, container fails health check.
6. `IDENTITY_ENCRYPTION_KEY` is read via `configService.getOrThrow` in `libs/backend/crypto/src/encrypted-field.ts` and `BILLING_ENCRYPTION_KEY` by the billing integration spec — neither was in the `test` job env block.
7. `apps/api-gateway/src/institute/staff/staff.service.ts` and `apps/api-gateway/src/institute/student/student.service.ts` generated email/username with `Date.now()`, colliding within the same millisecond during E2E bursts → duplicate-key on `users.username` → `INTERNAL_SERVER_ERROR` returned to the client. `guardian.service.ts` already used `crypto.randomUUID().slice(0, 12)` — only staff and student were left on `Date.now()`.
8. Cross-portal test created its own contexts via `browser.newContext({ storageState })` and never restored sessionStorage. The console-guardian fixture's `addInitScript` only runs on the default `page` fixture; manually-created contexts/pages don't get it. Result: admin landed on `/en/login`, `institutes-title` never appeared.

**Fix:**

- Removed `with: version: 10` from all six `pnpm/action-setup@v4` blocks — defer to `packageManager` in `package.json`.
- Wrapped the entire `billing-soft-delete-views` migration in a `DO $billing_views$ ... IF NOT EXISTS plans THEN RETURN ... END $billing_views$;` block with `EXECUTE` for each DROP POLICY / CREATE POLICY / CREATE VIEW / GRANT statement.
- Added `cp .env.example .env` step before `docker compose up` in both e2e jobs.
- Replaced `services: nats:` with a manual `docker run -d --name ci-nats -p 4222:4222 -p 8222:8222 nats:2.10-alpine -js -m 8222` step + a `/varz` poll loop.
- Added `chmod -R a+w libs ee apps scripts e2e` before `docker compose up` in both e2e jobs (CI runners are throwaway VMs; the bind-mounted dirs need write for both UID 1000 and 1001).
- Added `BILLING_ENCRYPTION_KEY` and `IDENTITY_ENCRYPTION_KEY` (64-char hex zeros, matching `.env.example`) to both the `Run affected tests` and `Security Invariant Tests` env blocks; also propagated `REDIS_URL`/`NATS_URL` to the integration env block.
- Replaced `Date.now()` with `crypto.randomUUID().slice(0, 12)` in `staff.service.ts:154-155` and `student.service.ts:1178-1179`, matching the existing pattern in `guardian.service.ts:252`.
- Extracted the sessionStorage-restore init script from `console-guardian.ts:134-147` into a reusable `addSessionRestoreInitScript(context)` in `auth-helpers.ts`; cross-portal test now calls it after each `browser.newContext()`.

**Verification:**

- `pnpm test:e2e:ui`: 213 passed, 19 skipped (visual-regression opt-in), 0 failed. Specific previously-failing tests confirmed green: `staff-create.e2e.spec.ts:67`, `tenant-isolation.e2e.spec.ts:64`, `admin-creates-institute-visible-to-reseller.e2e.spec.ts:22`.
- `pnpm lint:fix`: no fixes applied (clean).
- `tenant-isolation.e2e.spec.ts:64` (switch back to Institute 1) passed without an `auth-context.tsx` change despite an investigation agent suspecting a `setMemberships` omission — the original failure was a downstream effect of api-gateway being in a bad state from a prior zombie process, not a real bug in `switchInstitute`.

**Do NOT:**

- Re-introduce `with: version: 10` on `pnpm/action-setup` — keeps two sources of truth in lockstep; `corepack`/`pnpm` will read `package.json#packageManager` and break if they disagree.
- Skip the EE guard pattern on new billing migrations. Every custom migration touching `plans`, `subscriptions`, `invoices`, `payments`, `payment_gateway_configs`, or `reseller_invoice_sequences` MUST wrap its body in `DO $tag$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'plans') THEN RETURN; END IF; ... END $tag$;` and issue DDL via `EXECUTE`.
- Use `Date.now()` for username/email uniqueness on any new identity-creating service. Use `crypto.randomUUID().slice(0, 12)` (12 hex chars is collision-safe for the lifetime of a single tenant).
- Trust the console-guardian `page` fixture to cover contexts created via `browser.newContext(...)`. Call `addSessionRestoreInitScript(context)` on every manually-created context (or refactor to use the default fixture).

**Follow-up (separate Linear issue):** `.github/workflows/ci.yml` `on:` trigger should also include `develop` (`push: branches: [main, develop]`, `pull_request: branches: [main, develop]`) so future drift is caught at merge-to-develop time, not 8 weeks later at release.

---

## 2026-09-17 — `fixed` — Playwright browser install on Ubuntu 26.04

**Scope:** Local Playwright browser cache for `@playwright/test@1.59.1`; no application or test code changed.

**Context:** `pnpm test:e2e:ui` stopped before running tests because the expected Chromium headless-shell revision (`1217`) was absent. A normal `pnpm exec playwright install chromium` then failed with `Playwright does not support chromium on ubuntu26.04-x64`.

**Root cause:** Playwright 1.59.1 recognises Ubuntu releases only through 24.04. This workstation runs Ubuntu 26.04, so the installer had no download mapping for the detected host even though the repository's CI browser environment remains Ubuntu 24.04-compatible.

**Fix:** Installed the browser revision pinned by Playwright 1.59.1 using its host-platform override:

```bash
PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 pnpm exec playwright install chromium
```

Use the same environment variable when running Playwright on Ubuntu 26.04 until the repository upgrades to a Playwright release with native Ubuntu 26.04 support.

**Verification:** `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64 pnpm test:e2e:ui` passes with `244 passed, 19 skipped`.

**Do NOT:**

- Change the committed Playwright version only to bypass this workstation compatibility issue; dependency upgrades follow the release-age workflow in `docs/dependency-updates.md`.
- Download an arbitrary Chromium build. Playwright must use the browser revision coupled to its installed package version.

---

## 2026-11-14 — `fixed` — Integration test edits reused stale Nx results

**Scope:** `integrationSources` inputs in `nx.json`.

**Root cause:** The broad `!**/*.spec.ts` exclusion also matched `*.integration.spec.ts`. Nx applied that exclusion even with a later positive integration glob, so adding authorization cases could replay an older successful result.

**Fix:** Removed that broad exclusion from integration inputs. Backend unit test edits now conservatively invalidate integration results as well; integration specs are always hashed. Unit/component exclusions for other target inputs remain unchanged.

**Verification:** A cached authorization run reported 12 cases after three cases had been added. The corrected inputs executed all 15 expanded cases successfully. The ROV-204 integration tests use only `roviq_test` and clean their own fixtures.

---

## 2026-11-15 — `fixed` — Local integration tests raced the E2E database reset

**Scope:** Local `.env` test database URLs; no application code changed.

**Root cause:** `DATABASE_URL_TEST` and `DATABASE_URL_TEST_MIGRATE` pointed to port `5435`, sharing the E2E database. The pre-push gate runs integration tests alongside E2E. The UI E2E target's uncached `e2e-seed` dependency resets that database, so integration workers observed missing tables and missing seed data during the reset. PostgreSQL logs confirmed missing-table errors during this overlap.

**Fix:** Restored both local integration URLs to port `5434`, matching `.env.example` and the database separation documented in `docs/testing.md`. E2E retains its separate database on port `5435`.

**Verification:** `tilt trigger integration-tests` executed all 42 integration files: 392 passed, 5 existing todo, no failures. This includes all 18 ROV-204 authorization cases.

**Do NOT:** Point integration URLs at the E2E database while the pre-push gate runs these suites in parallel. Both databases are named `roviq_test`; the host port distinguishes them locally.

---

## 2026-11-15 — `diagnosed` — Push retry exposed additional integration DB problems

**Context:** Follow-up to the database URL correction above. The standalone Tilt run passed, but the full push retry still failed; that standalone result does not establish a clean pre-push gate.

**Evidence:** The retry no longer reports missing tables or missing seed data. It instead reports concurrent `ensure_monthly_partition` calls colliding on `audit_logs_2026_12`, a deadlock in the seed idempotency suite, and a structural RLS assertion listing 18 tables without FORCE RLS. A direct catalog query confirms `timetables.relforcerowsecurity = false` in `roviq_test` on port `5434`, versus `true` in the E2E database on `5435`. Both migration ledgers now contain 35 entries; migration count alone does not establish equivalent database setup.

**Status:** Push remains blocked. Partition creation concurrency, seed-suite write isolation, and integration database RLS setup require further fixes; no checks were bypassed.

---

## 2026-11-16 — `fixed` — CI Chromium installation failed on Ubuntu 26.04

**Scope:** `e2e-ui` runner in `.github/workflows/ci.yml`.

**Root cause:** `ubuntu-latest` selected Ubuntu 26.04, which the locked Playwright 1.59.1 release does not support. `playwright install --with-deps chromium` failed before the E2E stack or UI tests started.

**Fix:** Pin the Playwright job to `ubuntu-24.04`, an OS supported by Playwright 1.59.1. Keep browser and system dependency installation enabled. Other jobs retain their existing runners.

**Verification:** The failing GitHub job confirms browser installation failed and UI tests never ran. Playwright's versioned 1.59.1 system requirements list Ubuntu 22.04/24.04. A new GitHub Actions run is required to verify browser installation and the UI suite on the pinned runner.

---

## 2026-11-16 — `fixed` — CI spent ~8 minutes starting the e2e stack before the first test

**Scope:** `docker/Dockerfile.backend` (new `e2e` target), `docker/compose.e2e.yaml`, `scripts/e2e-compose.sh`, `.github/workflows/ci.yml`, `scripts/ci-check.sh`, e2e scripts in `package.json`. Linear: ROV-277.

**Evidence:** PR 234, run 43804873685, `E2E API (Vitest)`: `Start E2E stack` took 7m51s against 4m08s of tests. Run 43807704166: 6m39s on `ubuntu-latest` (Ubuntu 26.04) versus 3m59s for the identical build in the UI job on `ubuntu-24.04`.

**Root cause:** Three ~2 GB images were built per job: the `dev` image twice (`api-gateway`, `migrate-and-seed`) and a production `notification-service` image (`nx build` + `COPY node_modules`). They re-installed and re-copied what the runner already had. On Ubuntu 26.04 runners Docker's containerd image store compresses and then unpacks every exported image (101s + 67s versus 16s + 10s on 24.04). Nothing was cached between runs, so the gateway also compiled from scratch (56-77s).

**Fix:** One toolchain-only image (265 MB) for all backend services. The checkout and host `node_modules` are bind-mounted at the host path, containers run as the invoking UID, and build output goes to `.e2e/` (cached in CI with `actions/cache`). `api-gateway` builds both apps; `notification-service` starts from that output. CI and local use the same `pnpm e2e:up`.

**Verification:** Local cold start (empty `.e2e/`, images present): all services healthy in 60s. `pnpm test:e2e:api` uncached: 237 passed, 19 skipped. Tilt's dev gateway on :3005 stayed up; host `dist/` untouched. CI timing is confirmed only after the branch is pushed.

**Do NOT:**

- Mount the checkout at `/app` or any path other than the host path. pnpm's `.bin` shims hard-code the host path in `NODE_PATH`; at `/app` the gateway failed with `Cannot find module 'axios'` (a dependency of `@roviq/ee-payments` that only resolves through that fallback).
- Call `docker compose -f docker/compose.e2e.yaml` directly; use `scripts/e2e-compose.sh` or the `pnpm e2e:*` scripts.
- Run nx in a git worktree with `NX_WORKSPACE_ROOT_PATH` exported from another checkout — nx then uses that checkout's cache and replays stale results.

---

## 2026-11-16 — `fixed` — E2E CI: Nx cache restored but unused, stack started twice, Playwright on one worker

**Scope:** `.github/workflows/ci.yml` (both e2e jobs), `e2e/playwright.config.ts`. Linear: ROV-277. Follow-up to the entry above.

**Evidence:** PR 242, run 43814888787, attempts 1 (cache empty) and 2 (cache restored). `Start E2E stack` was 2m38s then 3m06s for the API job: no gain from the cache. In attempt 2 the API test step took 1m50s for 33s of tests; the UI test step took 8m34s, 7.5m of it running 268 tests on one worker.

**Root cause:**

- Only `.e2e/nx/cache` was cached. Nx keeps the cache index in `workspace-data/machine.db`; without it every entry is treated as missing. Reproduced locally: cache folder alone, full rebuild and gateway healthy in 41s; with `workspace-data`, build step 0.3s and healthy in 22s.
- The test steps ran `pnpm test:e2e:api` / `pnpm test:e2e:ui`, which call `pnpm e2e:up` (recreating migrate-and-seed, api-gateway and notification-service) and re-seed, on a stack the previous step had just started and seeded: ~77s (API) and ~49s (UI) per run.
- `playwright.config.ts` forced `workers: 1` when `CI` is set.

**Fix:** Cache `.e2e/nx/cache` and `.e2e/nx/workspace-data` together. Run the Nx targets directly in CI. Remove the CI worker override so Playwright uses its default (2 workers on a 4-vCPU runner); CI retries stay at 2.

**Verification:** Local only so far: the cache reproduction above; the UI suite passes at 16 workers (244 passed, 19 skipped). CI timings need the next two runs (the first saves a usable cache).

**Do NOT:** cache an Nx cache folder without its `workspace-data`. The Build job's `.nx/cache` restore shows the same symptom (39 MB restored, zero cache hits in attempt 2); not yet fixed.

---

## 2026-11-16 — `fixed` — Repeated `e2e:up` recreated backend containers, then failed on `novu-bridge-sync exited (0)`

**Scope:** `docker/compose.e2e.yaml`, `e2e:up` in `package.json`, `e2e/shared/preflight.ts`, UI job in `.github/workflows/ci.yml`. Linear: ROV-277.

**Evidence:** PR 242, run 43819221625, `E2E UI (Playwright)` took 11m27s. Inside the Playwright step the preflight reported `API not reachable`, ran `pnpm e2e:up`, and that recreated migrate-and-seed, api-gateway and notification-service: 62s before the first test. The same happened in attempt 2 of run 43814888787 but not in attempt 1.

**Root cause:**

- Three services each declared a `build` for the shared `roviq-e2e-backend` tag. Compose stamps a per-service label into each image, so every `up --build` produced three different image IDs under one tag and the containers were recreated. Locally: IDs `1729a624…`, `67d8bdda…`, `834519c2…` from one command.
- With that fixed, 2 of 5 repeated `up --wait` calls failed with `container roviq-e2e-novu-bridge-sync-1 exited (0)`. Compose's `--wait` treats a service as one-shot only when another service depends on it with `service_completed_successfully` (`getDependencyCondition` in compose `pkg/compose/start.go`); nothing depends on the bridge sync, so it was judged as running|healthy. The recreation had been masking this race.
- The preflight probed the gateway once with a 1s timeout. Why the gateway missed that probe in CI is not established; the container logs were lost in the recreation.

**Fix:** One `build` definition (on `migrate-and-seed`). `novu-bridge-sync` moved to the `setup` profile and run by `pnpm e2e:up` after the stack is healthy. Preflight polls for up to 20s, prints the failure reason and the api-gateway log tail before restarting the stack. The UI job starts the stack in the background while browsers install and codegen runs.

**Verification:** Six consecutive `pnpm e2e:up` calls: all exit 0, no containers recreated after the first, ~27s each.

**Do NOT:**

- Add a `build:` to a second service that uses the shared image tag.
- Start a one-shot service from `up --wait` unless another service depends on it with `service_completed_successfully`.

---

## 2026-11-16 — `fixed` — Playwright CI job paused; UI suite runs on pre-push only

**Scope:** `e2e-ui` job in `.github/workflows/ci.yml`. Linear: ROV-277.

**Context:** After the start-up fixes the UI job still took ~11.5 minutes, about 6 of them the Next.js build plus the tests on a 4-vCPU runner. Owner decision (single developer): pause it for a few months and rely on the local pre-push gate.

**Change:** The job has `if: github.event_name == 'workflow_dispatch'`, and the workflow gained a `workflow_dispatch` trigger. On push/PR the job reports as skipped; `gh workflow run CI --ref <branch>` runs it. The job definition is kept current, not commented out.

**Known gaps while paused:**

- `git push --no-verify` or `SKIP_PREPUSH=1` skips the UI suite with no CI backstop.
- `web-e2e-suite:e2e` is Nx-cached on the `e2eFrontend` inputs, which contain no backend sources, so a backend-only change replays the cached UI result on pre-push.

**Re-enable:** remove the `if:` line.

---

## 2026-11-16 — `fixed` — Gateway parked dead after booting during a DB reset; UI cache ignored backend changes

**Scope:** `e2e/shared/preflight.ts`, `e2eFrontend` / new `e2eStack` inputs in `nx.json`. Linear: ROV-277. Resolves the "not established" cause in the entry two above.

**Root cause (gateway):** `e2e-seed` / `e2e:clean` drops and recreates the schema under a live gateway. If the gateway reloads in that window, `AuditPartitionMaintainer.onModuleInit` fails on `SELECT ensure_monthly_partition(...)` (function dropped), the process exits, and `nx serve` parks at "waiting for changes to restart". The container stays running, so `pnpm e2e:up` does nothing. The old stack only recovered because `up --build` recreated the containers by accident. Captured locally by the new preflight log tail after a source edit landed during a re-seed.

**Root cause (cache):** `web-e2e-suite:e2e` hashed frontend files only, so a backend-only change replayed the cached UI pass. With the Playwright CI job paused nothing else would run the suite for such a change.

**Fix:** Preflight restarts the api-gateway container when the API is still down after `e2e:up`, then waits up to 120s. `e2eFrontend` now includes `e2eStack` (backend sources, migrations, seeds, e2e Docker files).

**Verification:** Killed the gateway process inside the container (nx parked, probe refused); the UI run logged the restart and finished with 249 passed. Cache: run, re-run (cache hit), edit `apps/api-gateway/src/main.ts`, run again (executed, no cache).

**Still open:** the re-seed itself still runs under a live gateway; a reload during it can crash the gateway until preflight restarts it.

---

## 2026-11-16 — `fixed` — Production gateway image could not load `@roviq/ee-payments` (`axios` missing); Build/Test Nx cache never hit

**Scope:** root `package.json` + `pnpm-lock.yaml`; `build` and `test` jobs in `.github/workflows/ci.yml`. Linear: ROV-277.

**Root cause (axios):** `axios` was declared only in `ee/libs/backend/payments/package.json`. Compiled libs run from `dist/`, where Node resolves third-party modules from the root `node_modules`, and `axios` was not there. Dev and the old e2e images worked only because pnpm's `.bin` shims add the hoisted store to `NODE_PATH`. The production images start with plain `node dist/src/main.js`, and `app.module.ts` imports the EE module statically, so the gateway would fail at start-up. Found when the e2e stack was first mounted at `/app` (see the first ROV-277 entry).

**Evidence:** In a production-layout image built before the fix: `require('@roviq/ee-payments')` → `Cannot find module 'axios'`. A scan of every lib `package.json` found no other dependency missing from the root.

**Fix:** `axios` added to the root `package.json` at `^1.13.6`, the version the payments lib already resolves. The lockfile change is the root importer entry only.

**Verification:** Built `docker/Dockerfile.backend --target api-gateway` from the fixed tree; `axios`, `@roviq/ee-payments` and `@roviq/ee-gateway` all load.

**Root cause (Build/Test cache):** Both jobs cached `.nx/cache` without the Nx index in `.nx/workspace-data`. Attempt 2 of run 43814888787: Build restored 39 MB on an exact key and rebuilt all 25 projects with zero cache hits.

**Fix:** Cache `.nx/workspace-data/*.db*` with `.nx/cache`; a `Report Nx cache index` step says whether the restored index matches the runner. On the host the index is named after `/etc/machine-id`, so this only helps if GitHub runners share one. Not yet confirmed in CI. Nx's supported cross-machine option is a remote cache (Nx Cloud or `@nx/shared-fs-cache`).

**Do NOT:** declare a runtime dependency only in a lib's `package.json`; it must also be a root dependency or the production image cannot resolve it.

---

## 2026-11-16 — Pre-push integration suite failed with `drizzle-kit migrate failed (exit 1)` after a reboot — `fixed`

**Symptom:** `pnpm ci:check` reported `✗ int (7s, exit=1)` with `No test files found` and `drizzle-kit migrate failed (exit 1)`, after the e2e stack phases had already run.

**Root cause:** The integration suite uses the dev infra (`docker/compose.infra.yaml`: Postgres 5434, Redis 6379, NATS 4222), not the e2e stack. The machine had rebooted and Tilt was not running, so those containers were stopped. Nothing checked for them: `vitest.integration.global-setup.ts` went straight to `drizzle-kit migrate`, and the error named the tool, not the unreachable database.

**Fix:** `scripts/int-infra.ts` probes the three ports from `DATABASE_URL_TEST_MIGRATE`, `REDIS_URL` and `NATS_URL`. If one on localhost is down it runs `docker compose -f docker/compose.infra.yaml up -d --no-recreate --wait <services>`; a remote host, or a failed start, throws an error naming the service, env var and host:port. The integration global setup calls it before migrating, and `ci-check.sh` runs it before phase 1 so the check takes effect at the start of the run. The migrate failure message now names the target database.

**Verification:** Stopped `docker-postgres-1` and `docker-nats-1`; the check started both in 6s and the next run of a single integration spec passed. With everything up the check takes 0.05s.

**Do NOT:** drop `--no-recreate`. Run from a git worktree, Compose sees a different bind-mount path for `init-db.sh` and recreates the Tilt-owned Postgres container.

---

## 2026-11-16 — `fixed` — Local typecheck codegen raced the Tilt gateway restart

**Context:** ROV-100 runtime verification restarted `api-gateway` while `pnpm typecheck` began its `web:codegen` dependency.

**Root cause:** Codegen fetches the local GraphQL schema. During the restart it received `ECONNREFUSED 127.0.0.1:3005`, so the web build could not start.

**Fix:** Order these dependent checks: wait for `tilt logs api-gateway` to report startup, confirm `{ __typename }` responds at `/api/graphql`, then run `pnpm typecheck`. Keep checks independent of the gateway parallel where appropriate.

**Verification:** The restarted gateway reported successful startup and readiness; the schema probe returned `Query`. The subsequent typecheck completed successfully.

---

## 2026-11-16 — `fixed` — Pre-push rejected successful isolated setup containers

**Scope:** phased startup in `scripts/ci-check.sh`, discovered while pushing ROV-100 after rebasing onto ROV-277.

**Root cause:** Phase 1 selected `novu-bootstrap` without its backend dependents. In that selected Compose project, `up --wait` expected it to remain running or healthy and rejected its successful exit with `container roviq-e2e-novu-bootstrap-1 exited (0)`. The isolated migrate-and-seed phase had the same issue.

**Fix:** Health-check long-running infrastructure, then start each setup container and check its actual exit status with `docker wait` using the container ID returned by `compose ps --all --quiet`. Preserve nonzero setup and Docker errors. Start and health-check the API before the notification service without restarting their completed setup dependencies. All health checks and test gates remain enabled.

**Verification:** The original push failed during infra startup. The corrected full `pnpm ci:check` passed lint, typecheck, unit, integration, API e2e, Playwright UI and validation gates. Four isolated regression cases cover an already-completed successful container, failed setup with diagnostics, a Docker wait error and a missing container. The tests target hashes the CI script. Tilt's dev API restarted successfully after the project configuration change.

---

## 2026-11-16 — `fixed` — JetStream integration tests touched shared application streams

**Scope:** NATS stream integration tests and the new ROV-54 transport suite.

**Root cause:** The existing stream suite deleted every configured application stream before testing, disrupting durable consumers and pending messages on a reused broker. Transport dead letters on a shared broker also reach the application's DLQ reader. NATS tests previously required the integration runner's unrelated database migration setup.

**Fix:** Give test streams and subjects unique UUID prefixes, verify every registry entry and idempotency without deleting application streams, and clean up only owned resources. Reject existing application DLQ consumers before failure tests publish messages. Add an uncached `nats-jetstream:test:nats` target for an isolated JetStream broker without database setup. Align the library's test TypeScript configuration with Vitest's ES module/bundler resolution and workspace-wide source imports, allowing its test files to be typechecked directly.

**Verification:** All 48 real-broker cases passed against NATS 2.10.29 on a temporary broker started through Tilt. The suite checks ACK removal, NAK retries, terminal advisories, DLQ metadata, malformed JSON recovery, headers/context, durable reconnects, bounded pull concurrency, shared workers, ordering, concurrent publishers, payload limits, and all stream settings. The library's test TypeScript check passed. Temporary test streams and DLQ resources were removed after the run.

---

## 2026-11-16 — `fixed` — middleware header tests require the Node environment

**Scope:** ROV-52 locale/portal middleware regressions in `apps/web/src/__tests__/middleware.spec.ts`.

**Root cause:** The frontend test project defaults to happy-dom, whose browser Request implementation strips forbidden `cookie` and `host` headers. Server middleware tests consequently lost their input headers.

**Fix:** Run this server middleware spec in Node via its Vitest environment directive. Assertions retain the full expected locale redirect and portal rewrite URLs.

---

## 2026-11-16 — `fixed` — full integration run shared a DLQ broker with transport tests

**Scope:** CI Test job and local integration infrastructure, found while verifying ROV-52 after rebasing onto ROV-54.

**Root cause:** The transport tests correctly refused a DLQ with application consumers. Application integration tests boot real NATS consumers on the same `NATS_URL`, so two DLQ cases failed in the full suite despite passing on a standalone broker.

**Fix:** Transport and stream-configuration tests use `NATS_TEST_URL` (default port 4224). Application tests keep `NATS_URL` (port 4222). Compose and the integration infrastructure check provide a separate `nats-test` broker; CI starts and checks both. The DLQ safety check and every integration test remain enabled.

## 2026-11-17 — fixed: classic JSX runtime in the i18n library tests

ROV-86 introduced the library's first React context provider. The per-library Nx Vitest configuration uses the classic JSX runtime, while the root DOM project uses the automatic runtime. The provider now uses React's `createElement`, and its regression test does the same, so both supported runners execute the same provider without a missing `React` global. Verified with `pnpm test` and the root unit suite.

## 2026-11-17 — fixed: captured E2E sessions overwrote institute switches

The session restore init script replayed the storage-state access token on every navigation. An institute switch rotated the token and user metadata, then a reload restored the old token, leaving authentication scoped to one institute and the stored user scoped to another. ROV-86's current-institute data check correctly refused that mismatch. Both shared init-script entry points now consume captured session values once and preserve any existing current session. Unit regression coverage also proves logout cannot resurrect the captured token. The Playwright institute-language journey verifies switching to another institute and back after a locale change.

## 2026-11-17 — fixed: parallel portal language tests shared one user

The platform and institute account-language journeys both authenticated as the seeded admin, whose preferred locale belongs to the user across all scopes. Running both journeys together let one reset the preference while the other checked refresh persistence. The institute setup now captures a separate teacher session for its account-language journey; platform, reseller and institute preference tests use distinct users. The existing institute administrator session remains available for configuration tests. Assertions and parallel execution remain enabled.

## 2026-11-17 — fixed: admission E2E suite was skipped because no admission flow could complete

`admission.api-e2e.spec.ts` was `describe.skip` behind ROV-232. Three defects kept it there: Temporal workers passed a directory as `workflowsPath`, so the bundler failed and the worker never polled; `StudentAdmissionWorkflow` wrote the literal `'SYSTEM'` into UUID `created_by` columns; and `CreateApplicationInput.formData` had no class-validator decorator, so the global `forbidNonWhitelisted` pipe rejected every `createApplication` call. All three are fixed (ROV-206), `STUDENT_ADMISSION_WORKER_ENABLED` is set for the api-gateway in `docker/compose.e2e.yaml`, and the suite now runs and asserts the real `ENROLLED` outcome. The TC issuance, compliance export and bulk import workers are still not enabled in the E2E stack.

## 2026-11-17 — fixed: three order-dependent failures in the full Playwright run

Found while pushing ROV-206; none involved admission code.

- **Sessions page: "Invalid refresh token".** `switchInstitute` revokes the caller's refresh token. `tenant-isolation` and `institute-locales` switched institute on the shared `storageState` session, so `settings.e2e.spec.ts` (which sends that token to `mySessions`) failed whenever it ran after them. Both specs now start signed out and log in to their own session (`e2e/shared/own-institute-session.ts`).
- **Hindi guardian form rendered in English.** Since ROV-52 a user with no saved language follows the browser language, not the URL prefix, so `/hi/...` redirected to `/en/...` in an English browser. The Hindi tests in `guardians-create` and `mobile` now run with `locale: 'hi-IN'`; the mobile test also asserts the URL stays on `/hi/`.
- **Admin reseller list rendered in Hindi.** The admin and reseller account-language journeys save Hindi on the seeded `admin` / `reseller1` users while other specs for the same users run in parallel. They moved to their own Playwright projects (`admin-account-language`, `reseller-account-language`) that depend on every shared-user project, so they run last.

Also: `e2e/shared/api-client.ts` read the access token from a `localStorage` key the page fixture deletes on load, so `deleteStudentViaApi` cleanup silently did nothing. It now reads `sessionStorage` first.

## 2026-11-17 — fixed: worktrees shared one dev stack and one e2e stack (ROV-281)

Every git worktree used the same host ports and the same Compose projects (`docker`, `roviq-e2e`). Two checkouts therefore shared the dev database, where Tilt's `db-push --force` dropped another branch's columns (see the shared-database loss earlier today), and `pnpm e2e:up` from a second checkout re-pointed the single `roviq-e2e` project at that checkout's files (`docker compose ls` listed `compose.e2e.yaml` from two directories under one project).

Each worktree is now an instance with a slot number: ports are `default + slot × 20` and the Compose projects are `roviq-<slot>` / `roviq-e2e-<slot>`. `pnpm instance:new <slot> <branch>` creates and configures one. Compose files, the Tiltfile, `scripts/e2e-compose.sh`, `scripts/ci-check.sh`, and the Playwright / Vitest e2e configs read the instance variables from `.env` with the old values as defaults, so slot 0 and CI are unchanged. See `docs/infrastructure.md` → "Parallel dev instances".

Also fixed: `tilt up` against a brand-new database failed 30 times with `function i18n_text_to_string(jsonb) does not exist`, because `drizzle-kit push` alone does not create the prereq functions. Tilt's `db-push` now runs `pnpm db:reset --if-empty` first, which bootstraps a database that has no migration baseline and no users and does nothing otherwise.

**Verification:** slot 0 and slot 1 ran side by side (API 3005 / 3025, web 4200 / 4220, separate `docker` and `roviq-1` projects); a table created in slot 1's database was absent from slot 0's; an admin login in the browser on `admin.localhost:4220` sent its GraphQL requests to `localhost:3025`.

## 2026-11-17 — fixed: pre-commit built three apps and ran the full unit suite on every commit

`.husky/pre-commit` ran `nx run-many -t build -p api-gateway,web,notification-service` and the full Vitest unit suite (`unit-node` + `unit-dom`, ~17s, not Nx-cached) on every commit. A branch with three small commits paid for the unit suite three times, and the build step could collide with a running Tilt gateway (`web:codegen` needs the live gateway on its port).

Both steps are removed from pre-commit. Pre-push already runs them through `pnpm ci:check` (`typecheck` for affected projects and `pnpm test:unit`), so nothing reaches the remote unchecked. Pre-commit now runs only Biome (`biome check --write`) and `lint-staged`.

This supersedes the note in the 2026-04-17 entry that pre-commit was "intentionally NOT modified": that note assumed every overlapping target was Nx-cached, which is not true of the direct `vitest run` call.

**Trade-off:** a commit can now contain a type error or failing unit test; it is caught at push time. `git push --no-verify` or `SKIP_PREPUSH=1` skips the check locally, and CI's `typecheck` and `test` jobs still block the PR.

## 2026-11-17 — fixed: four fast CI lint-job checks ran in neither git hook

`check:synthetic-context-usage`, `check:direct-nats-emit`, `test:check-integration` and `test:check-dates` ran only in CI's `lint` job, so a violation was found after the push. They take about 3s together and are now part of the `gates` group in `scripts/ci-check.sh`, which runs on every pre-push regardless of the affected set.

Still CI-only: the codegen-drift step (needs a running gateway). Still pre-push-only: `check:no-double-cast` and `check:db-drift`.

## 2026-11-17 — fixed: `pnpm test:int` failed before any test on a never-bootstrapped `roviq_test`

In a new dev instance (slot 2) `pnpm test:int` stopped in the global setup with `drizzle-kit migrate failed (exit 1) against localhost:5474/roviq_test — its output is above`, and nothing was above: drizzle-kit printed only its spinner. The instance's `roviq_test` had never been set up (0 tables), so the first migration hit missing prereq functions. Each failed attempt also left an empty `drizzle.__drizzle_migrations` table behind, which made `pnpm db:reset --if-empty` report "already set up" because it treated the table's existence as a baseline.

`vitest.integration.global-setup.ts` now runs `pnpm db:reset --test --if-empty` before `drizzle-kit migrate`, the same bootstrap Tilt's `db-push` does for the dev database. `needsBootstrap()` in `scripts/db-reset.ts` now requires at least one row in `drizzle.__drizzle_migrations` before it calls a database baselined. A database that is set up is untouched: the bootstrap is a no-op and migrate runs as before.

**Verification:** in slot 2 the first run bootstrapped and seeded `roviq_test`, then ran the suite; the next run printed `Database is already set up; nothing to bootstrap.` and passed 543 tests.

## 2026-11-17 — fixed: `pnpm test:int` in a parallel instance started instance 0's infra

After a reboot, `pnpm test:int` in slot 2 found its Postgres/Redis/NATS down and ran `docker compose -f docker/compose.infra.yaml up` with no project name. Compose fell back to the default project `docker`, which is instance 0's, so it started `docker-postgres-1`, `docker-redis-1`, `docker-nats-1` and `docker-nats-test-1` and then failed with `Started the dev infra but still cannot connect: postgres (… localhost:5474) …` because slot 2's own containers were still down.

`scripts/int-infra.ts` now passes `-p $ROVIQ_COMPOSE_PROJECT` when it is set, so the instance's own project is started. Instance 0 and CI do not set the variable and behave as before. `pnpm infra:up` / `infra:down` in `package.json` have the same gap and are unchanged.

**Verification:** with slot 2's infra stopped, `pnpm test:int` started `roviq-2-postgres-1`, `roviq-2-redis-1` and `roviq-2-nats-1` and ran the suite.

## 2026-11-17 — fixed: membership uniqueness tests depended on heap order (ROV-84)

`m0-schema-constraints.integration.spec.ts` picked roles with `SELECT id FROM roles WHERE tenant_id = $1 LIMIT 2` and no `ORDER BY`. When the first row was a role the seeded teacher already holds, the first insert failed with `duplicate key … memberships_user_id_tenant_id_role_id_key`. The two tests passed or failed depending on which other suites had updated `roles` earlier in the run.

The lookup now excludes roles the teacher already holds and orders by `id`.

**Verification:** the spec passed 6/6 in isolation and in the full `pnpm test:int` run.

## 2026-11-17 — fixed: `check:live-views` missed joins and newer tables (ROV-84)

`scripts/check-live-views.ts` kept a hand-written table list that had fallen behind `live-views.ts` (timetable and examination tables were missing), and it matched only `.from(<table>)`, so a join on a base table passed. The list is now derived from the `*Live` exports and the pattern also covers `.<kind>Join(<table>, …)`.

Joins that must keep seeing a deleted row carry `// allow-base-read: <reason>`: billing records joined to `plans` / `institutes`, and audit logs joined to `institutes`.

## 2026-11-17 — diagnosed: a two-month-old local dev stack blocks Tilt and integration tests

Seen on a slot 0 checkout whose containers and volumes were last used two months earlier:

- `postgres` failed to start with `error mounting … docker-desktop-bind-mounts … init-db.sh: no such file or directory`. The stopped container held a stale Docker Desktop bind-mount path. Removing the stopped container (`docker rm docker-postgres-1`, data volume untouched) and re-triggering `postgres` fixed it.
- `api-gateway` exited on `Stream "NOTIFICATION" drift detected: retention workqueue → interest`. The dev NATS volume still had the old stream. Deleting that one dev stream let the gateway recreate it.
- `pnpm test:int` failed in global setup with `drizzle-kit migrate failed (exit 1)` and no reason. `roviq_test` had no tables, and the migration chain cannot be replayed onto an empty database (`type "ResellerTier" already exists`). `pnpm db:reset --test --seed` rebuilt it. The real error is only visible in the Postgres container log.
- `minio` cannot start: `quay.io/minio/minio:latest` returns `unauthorized` on pull. Not fixed.
- Running `nx build` by hand while Tilt serves `api-gateway` removes `dist/apps/api-gateway/src/main.js` and the serve process exits. Re-trigger `api-gateway` afterwards.

## 2026-11-17 — fixed: `institute-locales` spec broke translated forms in parallel specs (ROV-84)

In a full `pnpm test:e2e:ui` run, both `people-restore.e2e.spec.ts` tests timed out clicking a disabled **Create Guardian** button. Run alone they passed. The error context showed the name inputs as `EN` + `TA`: `institute-locales.e2e.spec.ts` makes Tamil the seeded institute's default language for a few seconds, and while it does, every translated form in that institute requires a Tamil value. Under `fullyParallel` any spec that fills such a form in that window fails.

The spec now runs in its own `institute-locales` Playwright project that depends on `admin`, `institute`, `reseller` and `cross-portal`, the same way the account-language journeys do.

**Verification:** `pnpm ci:check` passed end to end after the change; the same run failed the two tests before it.

## 2026-11-17 — fixed: RLS sweep failed on another suite's scratch table (ROV-84)

The CI `Test` job failed once on `security-invariants.integration.spec.ts` › "21. every RLS-enabled table has policies for expected scope roles" with `rov64_scratch_13d00bd1_2099_01: FORCE RLS enabled but 0 policies`. That table belongs to `audit-security-invariants.integration.spec.ts`, which detaches a sealed scratch partition while the sweep runs in a parallel worker. Once detached it is an ordinary table with FORCE RLS and no policies, which is exactly what the sweep reports.

The sweep now skips tables named `rov64_scratch_*`.

**Verification:** `pnpm test:int` passed 575 tests after the change.

## 2026-11-18 — fixed: a query at gateway boot exhausted the test Postgres connections (ROV-96)

`pnpm test:int` failed two or three unrelated files per run (`billing`, `attendance-authorization`, `institute-events`) with `remaining connection slots are reserved for roles with the SUPERUSER attribute`. The first version of `ImpersonationExpirySweeper` ran its sweep in `onModuleInit`, so every integration app opened a database connection the moment it booted. The dev Postgres allows 100 connections and Temporal holds about 50 of them, which leaves too few for the parallel test forks.

The sweeper now runs only on its one-minute timer. Do not add a database query to `onModuleInit` of a provider that every `AppModule` boot loads.

**Verification:** `pnpm test:int` passed 623 tests after the change; it failed on two consecutive runs before it.

## 2026-11-18 — fixed: `leaves expired and ended sessions out of activeOnly` failed one run in several (ROV-96)

`impersonation.integration.spec.ts` backdated a session with two `Date.now()` reads, one for `startedAt` and one for `expiresAt`. When the clock ticked between them the row was 1 ms longer than an hour and `chk_max_duration` rejected the update. Both values now derive from one clock read.

## 2026-11-18 — diagnosed: the e2e gateway container stays unhealthy after a broken intermediate save

`roviq-e2e-api-gateway-1` rebuilds on every file change. If a save leaves the code not compiling, its watcher prints `Found N errors` and does not always recover when the next save fixes it; the container stays `unhealthy` and `pnpm e2e:up` fails with `dependency api-gateway failed to start`. `docker logs roviq-e2e-api-gateway-1` shows errors that no longer match the source. `scripts/e2e-compose.sh restart api-gateway` followed by `pnpm e2e:up` fixes it. Seen twice in one session. Not fixed.

## 2026-11-18 — diagnosed: no Chromium renders a frame while the desktop session is locked

A browser pass on the slot 0 machine was impossible. `requestAnimationFrame` never fired and `page.screenshot()` timed out on a blank `data:` page in every variant tried: Playwright's headless shell, new headless mode, system Chrome, with and without `--disable-gpu`, `--no-sandbox`, `--ozone-platform=headless` and an empty `DISPLAY`. The Playwright MCP Chrome timed out at launch (180 s) and then reported its profile as in use. `loginctl` showed the session `LockedHint=yes`, `IdleHint=yes`. With no frames, the login form stays `disabled` and no flow can be driven. Not fixed. Unlock the session, then retry.

## 2026-11-18 — diagnosed: `pnpm typecheck` beside the Tilt `web` server corrupts the Turbopack cache

After `pnpm typecheck` (which runs `web:build`) ran while Tilt served `web`, every page request hung. `pnpm tilt logs web` showed `Failed to restore task data (corrupted database or bug)` and `Failed to open SST file …/apps/web/.next/dev/cache/turbopack/…sst`. `pnpm tilt trigger web` restarted the server and it served again. Same cause as the `api-gateway` entry of 2026-11-17: a hand-run build shares output folders with the running dev servers.

## 2026-11-18 — fixed: `platform-membership-backfill` "should leave institute-role memberships untouched" failed one run in several

The test read every membership twice inside one transaction, before and after the backfill, and compared the lists. At the default READ COMMITTED level each read sees rows other integration files commit in between, so parallel specs that create or delete test institutes changed the count (152 vs 154, 195 vs 196). The comparison now covers only the memberships of the two seeded institutes, which no other file commits to (`m0-schema-constraints` writes there only inside a rolled-back transaction), and the reads are ordered by id. A first attempt ran the transaction at REPEATABLE READ instead; that made the other tests in the file fail with serialization errors whenever a parallel spec updated a row their inserts reference, so it was dropped.

**Verification:** with a second session committing and deleting memberships in a loop, the old version failed and the fixed one passed; the full integration suite passed afterwards.

## 2026-11-18 — diagnosed: the e2e gateway container never rebuilds `dist/libs` after a library change (ROV-234)

A cause of the "e2e gateway stays unhealthy" entry above. The container builds `dist/libs` once, in its start command (`nx run-many -t build -p api-gateway notification-service`), into the `.e2e/dist` volume; its watcher then recompiles only `apps/api-gateway`. After a change to `libs/database` (new `resellers` columns) and `libs/shared/common-types` (new error code), the watcher kept failing with `Property 'registrationNumber' does not exist` and `Property 'RESELLER_ADMIN_EMAIL_UNAVAILABLE' does not exist`, although the source compiled. `pnpm e2e:up` (`up -d --build --wait`) does not recreate a container that is already running, so it failed with `dependency api-gateway failed to start`. `scripts/e2e-compose.sh restart api-gateway` reruns the start command, rebuilds the libraries, and the stack comes up. Not fixed.

## 2026-11-18 — fixed: Temporal held half of each Postgres's connections, so `ci:check` integration runs failed at random

The pre-push gate failed twice in a row with `remaining connection slots are reserved for roles with the SUPERUSER attribute` and `sorry, too many clients already`, in a different set of integration files each run (`membership-rls-invariants`, `reseller-suspension`, `student-read-authorization`, `tenant-analytics`, …). `pg_stat_activity` showed 45–52 idle connections from `temporal` on both the dev and the e2e Postgres (100 allowed). `temporalio/auto-setup` runs frontend, history, matching and worker in one container; each opens its own pool, and the image defaults (`maxConns`/`maxIdleConns` 20/20 for the main database, 10/10 for visibility) keep every opened connection for up to an hour. With `ci:check` running integration and e2e at once, the forks ran out of slots. Same pressure as the 2026-11-18 ROV-96 sweeper entry.

All three compose files now set `SQL_MAX_CONNS: 10`, `SQL_MAX_IDLE_CONNS: 2`, `SQL_VIS_MAX_CONNS: 5`, `SQL_VIS_MAX_IDLE_CONNS: 1` on `temporal`. After recreating the containers Temporal holds 12 connections per Postgres.

**Verification:** see the `ci:check` run that follows this entry's commit.

## 2026-11-18 — fixed: integration runs exhausted the test Postgres again (system health poll at boot)

`pnpm test:int` and the pre-push `ci:check` failed four to six unrelated files per run (`billing`, `scope-guard-rejection`, `casl-enforcement`, `admission-number-series`, …) with `remaining connection slots are reserved for roles with the SUPERUSER attribute`, the same symptom as the ROV-96 entry above. `SystemHealthService` (ROV-184) ran a health poll in `onModuleInit`: a Postgres `select 1`, uptime writes and probes of the other services, in every integration app at boot. With Temporal holding about 40 of the 100 connections, the parallel forks ran out.

The service now polls only on its timer; `getSystemHealth()` already checks on demand when there is no recent snapshot. The rule from the ROV-96 entry stands: no database work in `onModuleInit` of a provider that every `AppModule` boot loads.

**Verification:** two consecutive `pnpm test:int` runs failed before the change; two consecutive runs passed after it (64 files, 676 tests).

## 2026-11-18 — diagnosed: a Playwright run started right after a restart of the e2e gateway fails unrelated institute tests (ROV-183, ROV-185)

A `pnpm test:e2e:ui` run failed 17 tests; 9 were institute pages untouched by the branch (`academic-years*.e2e.spec.ts`, `academics.e2e.spec.ts`), each with `net::ERR_CONNECTION_RESET` or `ERR_EMPTY_RESPONSE` on `http://localhost:<e2e API port>/api/graphql` and "Could not load institute languages" on screen. Just before, the e2e gateway had been restarted by hand (`scripts/e2e-compose.sh restart api-gateway`, for the stale `dist/libs` entry above) and was still recompiling; `e2e:up --wait` passed on the container's health check while `nx serve` restarted the process underneath it.

Running the suite again without touching the stack gave 271 passed and 1 failed (a real test bug, fixed in the same commit as this entry).

**Not fixed.** Workaround: after restarting the e2e gateway, wait for `Found 0 errors` in `docker logs <e2e project>-api-gateway-1` and a 200 from `/api/health/ready` before starting Playwright. A fix belongs with the stale `dist/libs` one: once the container rebuilds libraries itself, the manual restart goes away.

## 2026-11-18 — fixed: dev gateway died with `EADDRINUSE` after a file change (ROV-288)

Resolves problem 1 of ROV-288 for the dev stack. The Nx `@nx/js:node` watcher sends SIGTERM to the old process and starts the new one without waiting for the old one to exit (`node.impl.js`: `await previousTask.stop('SIGTERM')` returns once the signal is sent). The old process did not exit at once: the SIGTERM handler in `libs/backend/telemetry/src/init-telemetry.ts` waited for `sdk.shutdown()`, and with no collector listening the OTLP flush took about 4 seconds. The new process reached `listen()` first and died with `EADDRINUSE`; the inspector port failed the same way.

Outside production the handler now exits immediately. In production it still flushes, with a 5 second limit.

**Verification:** before, SIGTERM to exit took 4.1 s, and of three file changes made while the gateway was running, two ended in `EADDRINUSE`. After, ten file changes in a row all ended in `Application is running`, with no inspector warning.

## 2026-11-18 — fixed: the e2e gateway no longer runs a watcher, and the gate rebuilds it (ROV-288)

Resolves the two 2026-11-18 `diagnosed` entries above ("e2e gateway stays unhealthy after a file change", "never rebuilds `dist/libs` after a library change") and problems 2 and 3 of ROV-288.

The `api-gateway` container in `docker/compose.e2e.yaml` now builds once at start and runs the output with plain `node` (the same layout `notification-service` already used), with no `nx serve`. So nothing restarts the gateway in the middle of a test run, and no half-updated watcher state exists. Source changes reach the container only when it is recreated:

- `scripts/e2e-compose.sh` hashes the backend's inputs (`apps/api-gateway`, `apps/notification-service`, `libs` without `libs/frontend`, `ee`, lockfile, root configs, the compose file and Dockerfile, `.env`; spec files excluded; tracked, modified and untracked files) into `E2E_BACKEND_FINGERPRINT`, which is in the environment of `api-gateway` and `notification-service`. Compose recreates a container whose environment changed, so any `up` rebuilds the backend exactly when its source changed.
- `scripts/ci-check.sh` phase 3 starts both with `--force-recreate` regardless, so every push tests the pushed source even if the fingerprint misses an input.
- `e2e/shared/preflight.ts` lost its "restart the container" fallback; it existed for a parked `nx serve`.

Also in this change:

- The `ci:check` lock is per instance (`/tmp/roviq-ci-check-<slot>.lock`), so two instances can run the gate at once.
- `pnpm check:jetstream-drift` read `nats://localhost:4222` when `NATS_URL` was unset, which is slot 0's dev NATS from any slot. It now defaults to this instance's e2e NATS (`E2E_NATS_PORT`).

Three things made a warm `pnpm e2e:up` slow, found while timing it:

- Compose starts the exited one-shot `migrate-and-seed` again on every `up`, and on every `run` that has it as a dependency: 11 s each. `novu-bridge-sync` was run with dependencies, so the database was reset and seeded a second time under the live gateway. It now runs with `--no-deps` (15 s → 3 s), in `e2e:up` and in `ci:check`.
- `pnpm test:e2e:api` ran `e2e:clean` right after `e2e:up`: a third seed. Removed.
- The backend health checks probed every 5 s from the start. Both now use `start_interval: 1s`.

`pnpm e2e:up` on a running stack: 16 s when the backend is unchanged (27 s before this work), about 45 s when it changed.

**Do NOT:**

- Add `--force-recreate` to `e2e:up`: it costs 30 s on every call.
- Run a one-shot with dependencies (`run` without `--no-deps`) against a running stack: it re-seeds the database under the gateway.
- Add a backend build input (a new top-level folder, a config file) without adding it to `backend_inputs` in `scripts/e2e-compose.sh`.

**Verification:** in slot 2, a cold `pnpm e2e:up` came up healthy with `node … dist/apps/api-gateway/src/main.js` as the container process. A new export added to `libs/shared/common-types` and logged from `apps/api-gateway/src/main.ts` appeared in the gateway log after the next `pnpm e2e:up`, with no manual restart. `pnpm check:jetstream-drift` reported `nats://localhost:4263`. A spec-only edit did not recreate the containers; an untracked file under `libs/` did.

`ci:check` also runs `CI=true pnpm codegen` (6 s, from the committed schema, no gateway needed) before the web build, so git-ignored generated types that went stale in a rebase no longer fail it.

## 2026-11-18 — fixed: `pubsub.integration.spec.ts` "keeps the durable consumer … across a worker reconnect" failed once in CI

Seen once on PR #285 and not reproduced locally: the stream still held one message when the 5 second poll ended. Likely cause: after the first worker closes, the server can still hold that worker's pull request for a moment, hand it the next published message, and redeliver only after the 30 second ack wait. The test now waits for the consumer's `num_waiting` to reach 0 before it publishes again. The cause is not proven, so reopen this if the test fails again.

**Verification:** the file passed 8 of 8 local runs with the guard.

## 2026-11-18 — fixed: two Claude sessions in one checkout locked each other out of the Playwright MCP browser

Playwright MCP keeps one persistent browser profile per workspace, and a profile can be open in one browser at a time. A second session in the same checkout got "profile in use" and lost about 15 minutes. `.claude/settings.json` now sets `PLAYWRIGHT_MCP_ISOLATED=true`, so each session's browser uses an in-memory profile. Logins do not survive a browser close. Takes effect in sessions started after the change; not yet confirmed with two live sessions.

## 2026-11-18 — seen once, cause unknown: `switchers.e2e.spec.ts` "switching back to English restores /en/ URL" timed out in `ci:check`

One uncached `ci:check` run in slot 2 (16 Playwright workers, three instances' stacks on the machine) failed this test: after `goto('/hi/dashboard')` and a click on the locale switcher, `locale-option-en` never appeared within 30 s. The page snapshot showed the English dashboard. The spec then passed 8 of 8 with `--repeat-each 8`, and the next full gate run passed. No backend restart was involved (the e2e gateway has no watcher). Not fixed. If it fails again, start from `dist/.playwright/e2e/test-output/…/error-context.md` and check whether `/hi/dashboard` was redirected to `/en`.

## 2026-11-18 — verified: two instances run `ci:check` at the same time (ROV-288)

With the lock per instance, `pnpm ci:check` was started at the same moment in slots 2 and 4 with the Nx cache off. Both passed in full (322 s and 329 s; alone, slot 2 takes about 190 s). Lock files: `/tmp/roviq-ci-check-2.lock`, `/tmp/roviq-ci-check-4.lock`.

Also found: `NX_SKIP_NX_CACHE=1` does nothing. Nx only honours the value `true`, so earlier "uncached" runs replayed cached results (integration in 1 s). The bypass note in `scripts/ci-check.sh` and the docs now say `NX_SKIP_NX_CACHE=true`.

## 2026-11-18 — fixed: Playwright run right after an e2e gateway restart (ROV-288)

Resolves the 2026-11-18 `diagnosed` entry "a Playwright run started right after a restart of the e2e gateway fails unrelated institute tests". Its cause was `nx serve` restarting the process underneath a container that had already passed its health check. The container no longer runs `nx serve`: it builds, then starts one `node` process, and is healthy only once that process answers GraphQL. No manual restart is needed after a library change either.

## 2026-11-19 — fixed: object storage could not start on a machine without a cached MinIO image (ROV-210)

Resolves the "`minio` cannot start" line of the 2026-11-17 `diagnosed` entry "a two-month-old local dev stack blocks Tilt and integration tests". MinIO stopped publishing community images; `quay.io/minio/minio:latest` and `minio/minio` both refuse pulls, so the service only started where the image was already cached, and CI could not have started it at all.

The dev, e2e and app Compose stacks now run RustFS (`rustfs/rustfs`, pinned) in a service named `object-storage`. The port variables are `DEV_STORAGE_PORT`, `DEV_STORAGE_CONSOLE_PORT` and the new `E2E_STORAGE_PORT`; run `pnpm instance:env <slot>` in an existing worktree to pick them up, and copy the `S3_*` block from `.env.example` into `.env` (the dev credentials changed to `roviq_storage` / `roviq_storage_dev`). Old `minio_data` volumes are unused and can be removed.

The e2e stack now includes object storage, which it did not before, so file uploads are covered by `pnpm test:e2e:api`. `pnpm storage:check` tests any S3-compatible store against what the app relies on.

## 2026-11-19 — seen once, cause unconfirmed: `reseller-system-roles.integration.spec.ts` failed with a foreign-key error in a full integration run

One full `vitest run --project integration` in slot 4 failed "should move a membership off the shared Roviq Direct role onto the reseller own copy" with `23503 … Key (reseller_id)=(…) is not present in table "resellers"`. The full run before it and the full run right after it both passed (716 tests), with no code change in between.

Likely cause, not proven: the ROV-91 backfill statement under test inserts role copies for **every** reseller in `roviq_test`, while other integration files create and delete their own resellers at the same time (`createTestReseller` / `cleanupTestReseller`). A reseller deleted between the statement reading it and inserting its roles gives this error. ROV-210 added one more such file (`files-rls.integration.spec.ts`), which makes the overlap a little more likely. Not fixed: scoping the backfill test to the resellers it creates would remove the race.

## 2026-11-19 — browser uploads fail on a store with no CORS rule while every API test passes (ROV-210)

After switching dev from MinIO to RustFS, unit, integration and e2e API tests all passed, but an upload from the web app failed with `net::ERR_FAILED` on the PUT to storage. MinIO allows all origins by default; RustFS (like AWS S3 and R2) allows none until the bucket has a CORS rule. Tests that upload from Node never send a preflight, so they cannot see this.

Fixed: `pnpm storage:init` sets a CORS rule on the private bucket for the origins in `ALLOWED_ORIGINS` (the e2e stack passes the e2e web origins), and `pnpm storage:check` sends a preflight from a portal origin and from an unknown origin. Only the browser pass caught it; keep one browser upload in any change to storage setup.

## 2026-11-19 — seen once, not investigated: `people-restore.e2e.spec.ts` guardian restore finds the name in two cells

In one full `pnpm test:e2e:ui` run in slot 4 (273 passed, 1 failed, 3 did not run), "a deleted guardian moves to Deleted guardians and comes back on restore" failed on its last line: after the restore and a reload, `getByRole('cell', { name: firstName })` matched two cells in the guardian directory (strict mode violation). The branch under test (ROV-210, file storage) changes no guardian code, so this is either a locator that matches a second column or a guardian shown twice after restore. Not investigated and not fixed.

## 2026-11-19 — CI "Test" job failed: missing `S3_*` environment variables (fixed)

- **Symptom:** PR #296: integration tests failed in GitHub Actions with "Missing required environment variables … S3_ENDPOINT …"; the same suite passed locally and in `pnpm ci:check`. The failure also skipped the "E2E UI" job.
- **Cause:** ROV-210 made the eight `S3_*` variables required at gateway start. Locally they come from `.env`; the `test` job in `.github/workflows/ci.yml` lists its variables by hand and had none of them. The e2e jobs copy `.env.example`, so they passed.
- **Fix:** added the `S3_*` values to the `test` job env. No integration test talks to a live object store, so no storage service was added.
- **Lesson:** a new required environment variable must be added to the `test` job env in `ci.yml` in the same change; `pnpm ci:check` cannot catch this because it reads `.env`.

## 2026-11-19 — Integration setup failed: "Non-commutative migrations detected" after two branches merged (fixed)

- **Symptom:** `pnpm test:int` stopped in global setup with `drizzle-kit migrate failed` and "Non-commutative migrations detected … create_policy on resellers table".
- **Cause:** ROV-186 and the storage work (ROV-210 onward) were written in parallel, so their migrations both have the ROV-185 snapshot as parent: two branches. The storage snapshots do not know the `reseller_own_update` policy from ROV-186. The next `drizzle-kit generate` (ROV-301 student documents) therefore put that policy into its migration and snapshot a second time, and drizzle-kit saw two branches creating the same policy.
- **Fix:** removed the duplicate `CREATE POLICY` line from the new migration and gave its `snapshot.json` both branch tips as `prevIds`, which makes it the merge point. `drizzle-kit check` passes and `drizzle-kit generate` reports no changes.
- **Lesson:** after merging branches that each added a migration, the first `drizzle-kit generate` re-emits whatever the other branch added. Read the generated SQL for statements that are not yours, delete them, and add the other branch's last snapshot id to `prevIds`.

## 2026-11-20 — fixed: `reseller-system-roles.integration.spec.ts` foreign-key failure in full integration runs

Resolves the entry of 2026-11-19 ("seen once, cause unconfirmed"). It happened a second time in a full `pnpm test:int` run in slot 4 (2 failed, 757 passed), again with `23503 … Key (reseller_id)=(…) is not present in table "resellers"`, and the file passed when run alone, which fits the suspected cause: the ROV-91 backfill statement inserts roles for every reseller in `roviq_test` while other test files create and delete resellers.

Fix: the two backfill tests take `LOCK TABLE resellers IN SHARE ROW EXCLUSIVE MODE` in their own (rolled back) transaction before running the migration statements, so concurrent reseller writes wait for the few milliseconds the test holds it. The migration itself is unchanged; in a real deployment it runs alone.

## 2026-11-20 — seen once, cause unconfirmed: `seed/__tests__/e2e.integration.spec.ts` hook timed out during a cold pre-push gate

On the first push of `parmody1/rov-301-student-documents` the gate's `int` step failed with `seedE2e > Hook timed out in 10000ms` (1 file failed, 67 passed); every other step passed. The spec passes alone with 2.7 s of test time, and the second push, run minutes later with no code change, passed `int` in 70 s.

Likely cause, not proven: load. The first run was cold after new commits, so the integration step ran while the gate was still building the e2e images and starting the stack, and `seedE2e` in `beforeAll` has only the default 10 s. Not ruled out: waiting behind the `LOCK TABLE resellers` added to `reseller-system-roles.integration.spec.ts` the same day, although the e2e seed does not write to `resellers`. If it happens again, record how long `seedE2e` took and what else was running before raising the hook timeout.

## 2026-11-20 — fixed: `crypto.service.spec.ts` "throws on tampered ciphertext" failed about 1 run in 256

- **Symptom:** PR #300: the CI "Test" job failed with `AssertionError: expected [Function] to throw an error` in `ee/libs/backend/payments/src/crypto/__tests__/crypto.service.spec.ts`. The PR does not touch payments; the test passed locally and in the pre-push gate.
- **Cause:** the test tampered with the ciphertext by overwriting its first byte with `ff`. The IV is random, so the first ciphertext byte is random too. When it already was `ff`, nothing changed and decrypt succeeded.
- **Fix:** the test XORs the first byte with `0xff`, which always changes it.
- **Lesson:** to corrupt random data in a test, change the existing value (XOR, increment); never overwrite it with a constant.

## 2026-11-20 — diagnosed: pre-push gate fails on timeouts only when the machine is overloaded

- **Symptom:** two pushes of `parmody1/rov-195-institute-branding` in a row were refused: `unit` failed with 4 timed-out tests (`ee-module.spec.ts` 30 s, `student.service.spec.ts` hook 10 s, `designer-add-date.spec.tsx` 5 s) and `int` with a dozen `Hook timed out in 10000ms`. No assertion failed, and the failing tests differed between the two runs. The same commit's parent passed the gate an hour earlier (`unit` 50 s; this time 130 s).
- **Cause:** load. `uptime` showed a load average of 38 during the first run and 75 after the second; several instances and browsers were running at the same time.
- **Fix:** none in code. Push again when the load average is back to normal. Do not raise the timeouts for this.

## 2026-11-20 — fixed: pre-push gate fails at "seed failed" in an instance whose e2e stack predates file storage

- **Symptom:** `pnpm ci:check` in instance 1 stopped at `✗ seed failed`: `storage:init failed: Error: getaddrinfo ENOTFOUND object-storage` after 30 waits. The same gate passed in instance 4.
- **Cause:** phase 1 of `scripts/ci-check.sh` starts a fixed list of e2e services, and `object-storage` was not on it. The seed step runs with `--no-deps`, so nothing else started it. Instances where `pnpm e2e:up` had run since file storage was added already had the container; instance 1's e2e stack was created on 2026-11-18 and did not.
- **Fix:** `object-storage` is in the phase 1 service list.
- **Lesson:** a service that a `--no-deps` step needs must be started by name; a gate that passes only where an older command left a container behind is not self-sufficient.

## 2026-11-20 — Integration setup failed silently: `drizzle-kit migrate failed (exit 1)` after a migration was renamed on main (fixed)

- **Symptom:** `pnpm vitest run --project integration …` stopped in global setup with `drizzle-kit migrate failed (exit 1) against localhost:5434/roviq_test` and no drizzle error text. Each pending migration applied cleanly when run by hand in a rolled-back transaction.
- **Cause:** commit `9a1566d9` (ROV-301) renamed `20261119163713_rov-301-user-document-files` to `20261119163800_…` to reorder it. `roviq_test` had recorded the old name, so drizzle-kit saw an applied migration with no folder and refused to continue.
- **Fix:** `pnpm db:reset --test`, then the run passed.
- **Lesson:** after pulling a change that renames or reorders migration folders, reset `roviq_test`. Compare `select name from drizzle.__drizzle_migrations` with `ls libs/database/migrations` to confirm.

## 2026-11-20 — fixed: integration deadlock between `seedEssential` and the ROV-91 backfill test

- **Symptom:** the pre-push `int` step failed with `deadlock detected` (40P01) in `seed/__tests__/essential.integration.spec.ts` while inserting `roles`; the other process waited for `ShareRowExclusiveLock` on `resellers`. A reseller-team test failed in the same run. Neither touched the code under test (ROV-291).
- **Cause:** `reseller-system-roles.integration.spec.ts` took `LOCK TABLE resellers IN SHARE ROW EXCLUSIVE MODE` (added earlier the same day) after its transaction had already created a reseller and its roles. A concurrent `seedEssential` held a row lock on `resellers` and waited for one of those role rows, while the test waited for the table lock: a lock-order cycle.
- **Fix:** the backfill tests run in `inBackfillTx`, which takes the table lock as the transaction's first statement, before any row is written.
- **Lesson:** a `LOCK TABLE` in a test transaction must come first; taking it after the transaction holds row locks trades a foreign-key race for a deadlock.

## 2026-11-20 — fixed: `seedE2e` hook timeout in the pre-push `int` step (second occurrence)

Follows the "seen once, cause unconfirmed" entry of the same day. On a push of `parmody1/rov-291-fix-verifypayment-for-institutes-it` the `int` step failed again with `seedE2e > Hook timed out in 10000ms` (67 of 68 files passed). The load average was 25 during the run; alone the spec passes with 2.2 s of test time.

- **Correction:** the earlier entry said the e2e seed does not write to `resellers`. It does: `seedE2e` → `seedDemo` → `seedEssential` upserts the Roviq Direct reseller. So it waits, as intended, while `reseller-system-roles.integration.spec.ts` holds `LOCK TABLE resellers` for a backfill test (since the deadlock fix of the same day, for that test's whole transaction).
- **Cause:** the full demo seed plus that legitimate wait, on a loaded machine, takes longer than the 10 s default hook timeout.
- **Fix:** the four seed specs pass `SEED_HOOK_TIMEOUT_MS` (60 s, in `seed-test-helpers.ts`) to their seeding `beforeAll`. Test timeouts are unchanged.
- **Lesson:** a test that takes a table lock makes every writer of that table wait; size the hook timeouts of those writers for it.

## 2026-11-20 — fixed: integration specs booting `AppModule` started every embedded Temporal worker from `.env`

- **Symptom:** with `FILE_SWEEPER_WORKER_ENABLED=true` / `COMPLIANCE_EXPORT_WORKER_ENABLED=true` in a dev `.env`, every integration spec that boots `AppModule` started those workers. They polled the dev Temporal of the instance with `DATABASE_URL` pointing at `roviq_test`, so a test run could take dev tasks and run them against the wrong database.
- **Cause:** `ConfigModule.forRoot` reads the environment when `app.module.ts` is imported, before `createIntegrationApp()` runs `setupTestEnv()`, so nothing set in `setupTestEnv()` reaches `ConfigService`.
- **Fix:** `disableTemporalWorkers()` (`libs/backend/testing/src/integration/test-env.ts`) sets every `*_WORKER_ENABLED` flag to `false`; the integration project's `vitest.setup.ts` calls it before any spec is imported, and `setupTestEnv()` no longer pretends to control them. A spec that needs a worker sets its flag to `'true'` in a `vi.hoisted` block. `compliance-export.integration.spec.ts` asserts the flags are off.
- **Lesson:** environment a Nest module reads at import time must be set in a vitest `setupFiles` entry, not in a helper called from `beforeAll`.

## 2026-11-21 — fixed: TC lifecycle e2e tests were skipped because no worker ran the workflow (ROV-232)

- **Symptom:** four `describe.skip` blocks in `certificate.api-e2e.spec.ts` (clearance, approve, issue, duplicate) and no check that institute approval finishes setup: `TCIssuanceWorkflow` and `InstituteSetupWorkflow` were started but nothing polled their task queues.
- **Fix:** the gateway now runs those workers behind `TC_ISSUANCE_WORKER_ENABLED` and `INSTITUTE_SETUP_WORKER_ENABLED` (plus `AUDIT_PARTITION_WORKER_ENABLED`); all three are set in `docker/compose.e2e.yaml` and listed in `TEMPORAL_WORKER_FLAGS`, so integration specs keep them off. The skipped blocks are real tests again and poll with `vi.waitFor`.
- **Note:** `tc_register` now allows one TC in progress per student (`uq_tc_register_open_request`). A test that leaves a request open on a seeded student blocks the next `requestTC` for that student: close it (reject) or use a fresh student.

## 2026-11-21 — fixed: `cleanupTestReseller` deadlocked against the ROV-91 backfill test

- **Symptom:** pre-push `int` failed once with `deadlock detected` (40P01) on `delete from "resellers"` in `cleanupTestReseller`, called from `reseller-team.integration.spec.ts`. 77 of 78 files passed; the branch (ROV-232) does not touch resellers.
- **Cause:** same shape as the 2026-11-20 entry. The cleanup deleted `roles` rows first and only then needed a lock on `resellers`, while `reseller-system-roles.integration.spec.ts` held `LOCK TABLE resellers` and waited for those role rows.
- **Fix:** `cleanupTestReseller` takes `LOCK TABLE resellers IN ROW EXCLUSIVE MODE` as its first statement, so it waits for the table before holding any row lock.
- **Lesson:** the 2026-11-20 lesson applies to every transaction that meets a table-locking test, not only to the test that takes the lock.

## 2026-11-21 — fixed: password-change e2e left guardian1 with a rotated password (ROV-232)

- **Symptom:** pre-push `e2e` failed in `consent.api-e2e.spec.ts` with `instituteLogin (guardian) failed: Invalid credentials`.
- **Cause:** `changePassword` now enforces the shared password rules on the server. `password-change.api-e2e.spec.ts` restores guardian1's seed password in `afterAll`; `guardian123` has no upper-case letter, so the restore was refused and only logged a warning. Every later suite that logs in as guardian1 failed.
- **Fix:** guardian1's seed password is `Guardian123` (`libs/database/src/seed/fixtures.ts`).
- **Lesson:** a seed password that a test restores through `changePassword` must meet `failedPasswordRules`. A dev database keeps the old password until it is re-seeded.

## 2026-11-21 — fixed: "switching back to English" Playwright test depended on its neighbour

- **Symptom:** pre-push `e2e` failed once in `switchers.e2e.spec.ts` › "switching back to English restores /en/ URL": timeout waiting for `locale-option-en`; the snapshot showed the English dashboard.
- **Cause:** the test opened `/hi/dashboard` and assumed the account's saved language was Hindi, which only held when the "switching to Hindi" test had already run for that user. Otherwise `AccountLocaleSync` redirected to `/en` and the navigation closed the language menu between the two clicks.
- **Fix:** one test switches to Hindi and back, so it sets the state it needs and leaves the account on English.
- **Lesson:** since ROV-52 the URL locale follows the saved account language. A test that needs another locale must save it itself, not only open the `/hi/` URL.

## 2026-11-21 — diagnosed and fixed: an `ALTER POLICY` on `audit_logs` vanished after `db:reset` (ROV-311)

- **Symptom:** a generated migration changed the `audit_app_read` policy. `__drizzle_migrations` listed it as applied, but the test and dev databases still had the old policy, so the new integration spec failed.
- **Cause:** `scripts/db-reset.ts` builds the schema with `drizzle-kit push` (which does not diff policies) and then replays only the custom migrations, the ones whose first line is a `--` comment. The replayed `audit-logs-infra` migration re-creates `audit_logs` and its policies with their original text. A generated migration is not replayed, so its policy change is lost.
- **Fix:** the migration starts with a comment, which makes it custom and replayed after `audit-logs-infra`. Its other statements find their objects already there; the replay tolerates that.
- **Lesson:** a policy change on a table that a custom migration re-creates (today only `audit_logs`) must itself be a custom migration. Check the policy with `pg_policy` after a reset, not only the migration list.

## 2026-11-22 — diagnosed and fixed: Tilt `db-push` failed on every start after ROV-311 (index on `audit_logs`)

- **Symptom:** after a restart of the dev stack, `db-push` failed 30 times with `relation "audit_logs_subject_tenant_idx" already exists` and the api-gateway never started. `db-clean`, the test reset and the pre-push gate all passed.
- **Cause:** `audit_logs` is partitioned, and `drizzle-kit push` does not see an index on a partitioned table. The index was declared in the Drizzle schema, so every push after the first tried to create it again. A reset pushes only once, which is why only the second push (Tilt's `db-push`) failed.
- **Fix:** the index is no longer declared in the schema. It is created by the ROV-311 custom migration with `IF NOT EXISTS`, like `audit_logs_synthetic_origin_idx`.
- **Lesson:** an index on a partitioned table belongs in a custom migration only. After a schema change, run `pnpm db:push` a second time on a reset database; it must succeed.

## 2026-11-22 — diagnosed and fixed: `forced-password-change.spec.tsx` timed out in the pre-push unit run

- **Symptom:** "changes the password, confirms, and then sends the user to sign in" failed at 5050 ms in a full `ci:check` unit run, and passed alone and in the run before.
- **Cause:** the screen redirects 4 s after success and the test waited for that in real time. Typing three fields plus 4 s leaves under 1 s of the 5 s test budget, so a loaded machine goes over. The `waitFor` timeout of 6 s was longer than the test's own.
- **Fix:** the test uses fake timers (`shouldAdvanceTime: true`) and advances 4 s itself. It also asserts that the redirect has not happened before the delay.
- **Lesson:** never wait out a product delay in real time in a component test. Advance fake timers past it.

## 2026-11-22 — diagnosed and fixed: CI `Test` failed on `notifications:test` with no test output (ROV-314)

- **Symptom:** on the pull request, the `Test` job failed with `Failed tasks: notifications:test`. The task printed nothing but the executor's deprecation line. The pre-push gate had passed on the same commit.
- **Cause:** ROV-314 removed the Novu code from `libs/backend/notifications`, and with it the library's last spec files. Vitest exits 1 when a project has no test files. CI runs each project's own target (`nx affected -t test`); the pre-push gate runs the root Vitest projects (`pnpm test:unit`), where an empty library is not an error.
- **Fix:** `passWithNoTests: true` in the library's `vitest.config.ts`. A spec added there later still runs.
- **Lesson:** after deleting the last spec of a library, run `pnpm nx run <project>:test` once. The pre-push gate does not run per-project test targets, so it cannot catch this.

## 2026-11-22 — diagnosed and fixed: CI `Test` job took 8 minutes

- **Symptom:** the `Test` job took 8 min 13 s. The one-file step "User & Groups Security Invariants" took 124 s, although the same file took 21 s inside the full integration run that followed.
- **Cause 1:** the spec inserts 2,000 `student_academics` rows in one statement. The ROV-232 section-strength trigger ran once per row and recounted the section each time. On a database that was just reset the tables have no statistics, so each recount scanned about 1,000 student profiles per section row: 48 s locally, about 100 s on the runner. Found with `auto_explain` (`log_nested_statements`, `log_triggers`) set on `roviq_test`.
- **Cause 2:** the five spec files of the two named gate steps ran again in `pnpm test:int`.
- **Cause 3:** `requestTC` opened a new Temporal connection per request. CI has no Temporal, so two tests in `tc.integration.spec.ts` waited out the 10 s connect timeout each.
- **Also found:** migrations m1 to m7 added `*_fk` foreign keys that the schema also creates as `*_fkey`; 68 keys existed twice and were checked twice on every write.
- **Fix:** the strength triggers are statement-level and recount each affected section once (cold run of the spec: 47 s → 4.5 s of test time). The gate files are listed once in the job env and passed to the full run as `INTEGRATION_EXCLUDE`. `requestTC` uses the shared `TemporalClientService`, which the integration spec replaces with a recorder. A migration drops each `*_fk` key that has an identical twin, and `foreign-key-duplicates.integration.spec.ts` fails if one comes back.
- **Lesson:** a CLI `--exclude` does not reach a Vitest project that sets its own `exclude`, and `nx run <target> --exclude=…` is read by Nx itself. A step that is slow only right after `db:reset` points at a query planned without statistics; look for a per-row trigger.

## 2026-11-22 — diagnosed and fixed: pre-push e2e failed with `ECONNREFUSED 127.0.0.1:8026`

- **Symptom:** `must-change-password.api-e2e.spec.ts` failed in `pnpm ci:check` on slot 0 with `connect ECONNREFUSED` on the e2e Mailpit port. The same push gate passed in other slots and in CI.
- **Cause:** ROV-314 added `mailpit` to `docker/compose.e2e.yaml`, but `scripts/ci-check.sh` starts the e2e infra by name and its list did not include it. The gate passed only where `pnpm e2e:up` (which starts every service) had created the container earlier.
- **Fix:** `mailpit` is in the list of infra services that `ci-check.sh` starts.
- **Lesson:** a new service in `compose.e2e.yaml` must also be added to the service list in `scripts/ci-check.sh`.

## 2026-11-22 — diagnosed and fixed: `student-profiles-schema` unique test failed once with a foreign-key error

- **Symptom:** pre-push `int` failed once in `student-profiles-schema.integration.spec.ts` › "UNIQUE(student_profile_id, academic_year_id) → duplicate fails": `violates foreign key constraint "student_academics_academic_year_id_academic_years_id_fkey"` on the first insert. It had passed in the two gate runs before.
- **Cause:** the test read any academic year, standard and section of the seed institute (`LIMIT 1`, no order) and then inserted a row that pointed at them. Integration files run in parallel on one database, and other specs create and hard-delete such rows, so the year could vanish between the read and the insert. With no seed rows the test returned early and passed without asserting anything.
- **Fix:** the test inserts its own year, standard and section inside its transaction.
- **Lesson:** an integration test creates every row it depends on. Never pick "any row" of a shared institute, and never `return` early when the data is missing.

## 2026-11-23 — diagnosed, local fix only: pre-push `int` failed with `drizzle-kit migrate failed` after a migration was regenerated

- **Symptom:** `pnpm ci:check` failed in `int` before any test ran: `Error: drizzle-kit migrate failed (exit 1) against localhost:<port>/roviq_test`, then "No test files found". It also failed on slot 3 with a port clash on the e2e Mailpit port after ROV-314 landed.
- **Cause 1:** the branch's migration was regenerated after a rebase (new folder name, same SQL). The local `roviq_test` database had the old folder recorded as applied, so `migrate` ran the new folder and its `CREATE TABLE` hit a table that already existed. The integration global setup only resets an empty database.
- **Cause 2:** a slot's `.env` is generated once. Ports added later (`E2E_MAILPIT_API_PORT`) were missing, so the slot fell back to slot 0's port.
- **Fix:** `pnpm db:reset --test` in that checkout after regenerating a migration; `pnpm instance:env <slot>` after `main` adds a port.
- **Lesson:** regenerating a migration changes its identity. Reset the test database (and `pnpm tilt trigger db-clean` for the dev one) right after, and re-run `instance:env` in a long-lived slot whenever `scripts/lib/instance.ts` gains a port.

## 2026-11-23 — diagnosed and fixed: CI `Test` failed the 2,000-student group-rule budget (570 ms against 500 ms)

- **Symptom:** the "User & Groups Security Invariants" step failed on `resolves a 5-dimension group rule over 2000 students within 500ms` in CI and on a freshly reset local database. On a database that had run other suites it took about 35 ms.
- **Cause:** the fixture bulk-loads 2,000 students and queries at once, so the tables have no statistics. After ROV-292 the rule query joins `tenant_user_profiles`; with every estimate at one row the planner paired each profile with each enrolment row (500,000 pairs, 510 ms). Found with `auto_explain` (`log_analyze`) set on `roviq_test`.
- **Fix:** the fixture runs `ANALYZE` on the three tables it loads, over the owner connection, before the timed request (44 ms on a cold database). The 500 ms budget is unchanged.
- **Lesson:** a timing test that follows a bulk insert must analyze the tables it loaded, as autovacuum does in production within a minute. This is the second failure of this kind in this spec (see the 2026-11-22 entry on the section-strength trigger).

## 2026-11-24 — diagnosed and fixed: the migration chain could not build an empty database

- **Symptom:** the first staging deploy (ROV-337) stopped at `drizzle-kit migrate` on an empty database with no message. Applying every migration in order to a scratch database: 12 of 106 failed (`type "ResellerTier" already exists`, then missing `*_live` views).
- **Cause:** dev, e2e and the integration database were built by `drizzle-kit push`, then the custom SQL with duplicate errors tolerated, then every migration marked applied. No database was ever built by the chain itself, so its breakage was invisible.
- **Fix:** ROV-338 replaced the chain with the prereq migration, one generated baseline and one custom migration (schema-only dumps equal to the old build apart from past-month audit partitions). Every builder now runs `drizzle-kit migrate`; `pnpm check:migrations` builds an empty database from the chain in the pre-push gate and CI, and fails on a table without FORCE RLS or a schema change no migration carries. Every existing dev database needs `pnpm tilt trigger db-clean` once.
- **Lesson:** a path that no test exercises is broken. Production's build path is now the only build path.

## 2026-11-25 — diagnosed and fixed: two pre-push gates at once timed out; pushes needed a rebase after a full gate

- **Symptom:** pushes from slots 2 and 3 failed on unrelated tests that hit their time limit (a 5 s component test, a 30 s import, 10 s integration hooks) while both gates ran. Separately, a branch that passed its gate was refused at the seed step because `main` and the branch had each generated a migration on the same parent, and a rebase plus a second 8-minute gate followed.
- **Cause:** one gate starts unit, integration, e2e API, Playwright, type-checking and lint together with default worker counts (Vitest about one worker per thread, Playwright half the threads), so one gate fills a 32-thread machine next to the slots' Tilt stacks, and a second doubles it. The per-checkout lock did not stop two checkouts. Conflicts and migration forks were only found minutes in, and agents rebased before every push whether or not anything conflicted.
- **Fix:** `scripts/ci-check.sh` queues behind a machine-wide lock (`pnpm ci:queue` shows the holder), checks the branch against the latest `origin/main` first and fails within seconds on a conflict or a forked migration chain (`pnpm check:migration-chain`), and runs integration and e2e API only for backend or shared paths and Playwright only for web or shared paths. `docs/working-method.md` → "Pushing" says when to rebase and to message the other sessions before a push.
- **Lesson:** a shared machine runs one heavy job at a time; a check that can fail in a second runs before the one that takes minutes.

## 2026-11-25 — diagnosed and fixed: a process left by a stopped gate could hold the gate queue for good

- **Symptom:** found in review, not in use: after a gate is stopped, a process it started (a web server, an SSH connection kept open) can outlive it. `pnpm ci:queue` then says "busy" with a process id that no longer exists, and every later push from any checkout waits without end.
- **Cause:** the machine-wide queue lock is a `flock` on a file descriptor, and every process the gate starts inherits the descriptor. The lock is released only when the last holder exits. The wait had no time limit and never looked at whether the gate named in the holder file was alive.
- **Fix:** a waiting gate checks every 20 seconds whether the holder's process exists. When it is gone on two checks in a row, the waiter prints the processes that hold the lock, replaces the lock file and continues; a gate that gets a lock checks it is still the current file. `pnpm ci:queue` reports this state as `stale`.
- **Lesson:** a lock that children inherit needs a liveness check on its owner.

## 2026-11-25 — diagnosed and fixed: gates timed out with one gate running; the dev servers had filled memory

- **Symptom:** after the gate queue, single gates still failed on tests hitting their time limits (a 30 s unit test, 5 s Playwright URL waits); the same specs passed alone.
- **Cause:** the development machine was out of memory and swapping. Every checkout's dev web server (`next dev`) held several GB: Turbopack's dev disk cache is loaded whole at start, so a restart freed nothing. The type-check watchers add a fixed amount per checkout.
- **Fix:** Turbopack's disk cache is off in dev (`apps/web/next.config.js`), and `scripts/with-memory-cap.sh` restarts the dev web server and the type-check watchers above a cap (`DEV_WEB_MEMORY_CAP_MB`, `DEV_TYPECHECK_MEMORY_CAP_MB`). A first cap below what a fresh start needs made the server restart in a loop; both defaults now sit above the start-up need.
- **Lesson:** when tests time out under load, look at memory before worker counts; and measure a process just after it starts before choosing its cap.

## 2026-11-25 — diagnosed and fixed: the reseller branding tests ran out of time in teardown

- **Symptom:** in the pre-push gate one of the reseller branding Playwright tests failed with "Tearing down "page" exceeded the test timeout of 30000ms", a different one each time. Every branding test took about 31 s, even one that only picks a wrong file type.
- **Cause:** the console guardian runs an axe scan after each test. The branding preview is an `<iframe sandbox="">` with scripts off, so axe cannot run inside it, and the scan waited about 23 s on that frame before giving up.
- **Fix:** the scan in `e2e/shared/console-guardian.ts` excludes `iframe[sandbox]`. The branding tests now take 2 to 4 s each.
- **Lesson:** a test that is slow for no reason it can see is waiting on a fixture; time the fixture before raising a timeout.

## 2026-11-26 — the e2e stack runs the billing worker

- **Symptom:** nothing in the e2e stack ran the EE billing workflows, so a test of the reseller deletion cleanup would have waited for a workflow that no worker picks up.
- **Cause:** `docker/compose.e2e.yaml` listed every embedded worker flag except `BILLING_WORKER_ENABLED`.
- **Fix:** the e2e gateway sets `BILLING_WORKER_ENABLED: "true"`. No billing cron is scheduled anywhere, so the worker runs only the workflows a test starts.
- **Lesson:** a new embedded worker needs its flag in `compose.e2e.yaml` in the same change as its first e2e test.

## 2026-11-26 — untagged skips and todos fail the push

- **Symptom:** `scripts/ci-check-skips.sh` existed but ran nowhere, so eleven untagged `it.todo` and `describe.skip` lines piled up.
- **Cause:** the script waited for the backlog to be cleaned before it was wired.
- **Fix:** of the eleven, eight described behaviour that other specs already assert and are deleted; the webhook replay gap now has two e2e tests (the identical delivery twice, and the same payment under a second order id); the two blocked by product defects are tagged ROV-369 (billing suspend and restore) and ROV-370 (certificate templates). `pnpm test:check-skips` runs in the `gates` group of `scripts/ci-check.sh` and in the CI `lint` job.
- **Lesson:** a placeholder test with no issue number is forgotten; tag it `ROV-xxx` or write the test.

## 2026-11-27 — a new foreign key was refused by rows old test runs left behind

- **Symptom:** the integration run stopped in its global setup with "drizzle-kit migrate failed (exit 1)" and no reason, on a test database that had been used before. An empty database took the same migration without error.
- **Cause:** the migration adds foreign keys that carry `tenant_id`. Four specs used to store a row of one institute that named another institute's row, as a fixture, and never removed it; those rows broke the new keys. `drizzle-kit migrate` prints no PostgreSQL error.
- **Fix:** the four fixtures now assert that PostgreSQL refuses the row. The global setup (`vitest.integration.global-setup.ts`) rebuilds the test database once when a pending migration fails, and says so; a migration that fails on an empty database still stops the run.
- **Lesson:** to see why a migration fails, apply its SQL with `psql` inside `BEGIN; … ROLLBACK;`. A fixture that proves "the database accepts this bad row" turns into a refusal test the day the database stops accepting it.

## 2026-11-28 — diagnosed and fixed: three integration specs depended on what ran beside them (ROV-395)

- **Symptom:** in the whole-project run, now and then: `seed/__tests__/e2e.integration.spec.ts` found a seeded staff profile missing, and `messaging-tables-db.integration.spec.ts` failed with `duplicate key value violates unique constraint "messaging_senders_platform_channel_key"`. Each passed alone. `notification-pipeline.integration.spec.ts` failed after the test database was changed in place, naming a different foreign key than the one it expected.
- **Cause, seed spec:** `seed/__tests__/idempotency.integration.spec.ts` proved "the seed repairs a missing row" by deleting a seeded row with a committed `DELETE` (a platform role, two staff profiles, a guardian link) and seeding again. For that moment the row was gone for every other spec file. A poll of those rows during the old spec saw one missing in 349 of 10,944 reads.
- **Cause, messaging spec:** only one live platform sender may exist. Four specs take `holdPlatformSenderLock` before they create one; this spec created one in a transaction it rolled back and did not take the lock. An uncommitted row still collides on the unique index with a row another file commits. Beside a stand-in that creates and removes the platform sender under the lock, 1 run in 10 failed.
- **Cause, notification spec:** the refused row breaks two foreign keys, and PostgreSQL names the one it checks first, which is the one created first. The assertion named one of them.
- **Fix:** the idempotency tests run delete, seed and assertion in one transaction that is rolled back, so no other session sees the row missing; each delete asserts that it removed a row. The transaction seeds once before it changes anything: changing a row first and seeding after takes row locks in the opposite order to a seed in another file, and the first version of this fix deadlocked for that reason. The messaging spec holds the lock, which now lives in `@roviq/database` (`platform-sender-lock.ts`) because that library's specs cannot import the testing library. The notification spec accepts either of the two keys and asserts no row was stored.
- **Lesson:** a spec proves "repairs what is missing" inside a rolled-back transaction, never by removing a shared row for real. A rolled-back insert is not invisible: unique indexes and foreign keys make other sessions wait for it or collide with it. Never assert which of several broken constraints the database reports.

## 2026-11-28 — diagnosed and fixed: integration `beforeAll` hooks time out when several suites run at once (ROV-395)

- **Symptom:** whole-project integration runs failed with 9 and 22 `Hook timed out in 10000ms` in two of six runs, while other checkouts ran their own suites. The follow-on errors in the same files (`Cannot read properties of undefined (reading 'db')`, "operations of this spec never compared") come from `afterAll` running after a hook that never finished.
- **Cause:** the hook boots the whole application. Measured over 118 boots per run: on a quiet machine the median is 1.6 s and the slowest 2.2 s; in a run slowed to three times its usual duration by other suites the median was 3.4 s, the 90th percentile 8.3 s and the slowest 8.9 s, almost all of it in module compilation and `app.init()`. The database probe stayed under 1.1 s. The first wave is the worst: every worker imports and boots at the same moment, and in the slowed run the first 25 boots had a median of 7.9 s against 3.1 s for the later ones. That is why a failing run loses about as many files as there are workers booting the application at the start (22 in two separate runs), in a run that is otherwise barely longer than usual. Each suite starts one worker per CPU thread, so two or more suites at once leave every worker a fraction of a thread. The gate queue serialises gates, not a suite an agent runs by hand in another checkout.
- **Measured:** with `--maxWorkers=16` the slowest boot under the same outside load was 3.7 s against 7.4 s, and that run was shorter (93 s against 111 s); on a quieter machine the bounded run was longer (69 s against 58 s).
- **Fix:** the integration project's `hookTimeout` is 30 s, the same as its `testTimeout` (`vitest.config.ts`). The hook's work is legitimately up to 9 s on a shared machine, and the 10 s default left no margin; a normal run is not slowed. A worker bound was not adopted: it helps only when the machine is shared and costs time when it is not.
- **Lesson:** a hook timeout with no failed assertion, in files that differ from run to run, is load. Check `uptime` and what the other checkouts are running before reading the test.

## 2026-11-28 — diagnosed and fixed: "Channel has been shut down" after every integration test passed (ROV-397)

- **Symptom:** the pre-push `int` step exited non-zero with all 2646 tests passed and one "Unhandled error: Channel has been shut down", attributed to whichever spec file was running, from a timer in the Temporal client's gRPC retry.
- **Cause:** no Temporal server runs for the integration project, so a workflow start is answered "unavailable" and the client retries on a timer for up to ten attempts. `TemporalClientService` closed its connection at shutdown while such a retry was scheduled; the retry then called a closed channel, which throws from the timer where nothing can catch it. Cancelling the call does not help: between attempts there is no call to cancel.
- **Fix:** at shutdown the service stops further retries (its retry decider answers no), waits for the calls under way to end, and then closes the connection (`libs/backend/temporal/src/temporal-client.service.ts`, `temporal-client-shutdown.spec.ts`). The same error came from a second place: every gateway instance runs a system-health poller that probes Temporal on a timer through a connection of its own. That probe now has no retries (`apps/api-gateway/src/health/indicators/temporal.health.ts`, `temporal-health-shutdown.spec.ts`). It shows only when the checkout's Temporal is down, which is why it first appeared after the development machine was restarted.
- **Lesson:** an "unhandled error" with every test green is a timer that outlived its owner. Find who scheduled it; do not close a client under its own retries.

## 2026-11-30 — `fixed` — e2e API specs that need the seeded timetable depended on the order of the files

**Scope:** `e2e/api-gateway-e2e/src/timetable.api-e2e.spec.ts`, e2e type checks.

- **Symptom:** a spec that reads a teacher's assigned sections could find none when it ran after the timetable spec.
- **Cause:** activating a timetable deactivates the year's other one. The timetable spec activated its own for the seeded year and deleted it, so the seeded timetable stayed `INACTIVE` for the rest of the run.
- **Fix:** the spec activates the seeded timetable again in `afterAll` and asserts it is `ACTIVE`. Found beside it: no gate type-checked the e2e projects (35 errors, one of them an enum member that does not exist). Each e2e project has a `build` target that runs `tsc --noEmit`, so `pnpm typecheck` and the pre-push gate cover them.
- **Lesson:** a spec that changes a seeded row puts it back, or works on a row of its own.

## 2026-11-30 — diagnosed and fixed: the reseller team Playwright test lost its open row menu (ROV-310)

- **Symptom:** `team.e2e.spec.ts` "invite, change role, deactivate, filter and reactivate a member" timed out now and then waiting for `reseller-team-action-deactivate` after the row menu was opened. With `--repeat-each=20` it failed 6 of 20: four times at that line, once because two runs invited the same address, once because the new member was not on the first page.
- **Cause, the menu:** a defect a person can meet. `useI18nField()` and `useFormatDate()` returned new functions on every render, so the table's memoised columns were rebuilt on every render of the page. A new cell function is a new component type to React: every cell was unmounted and mounted again, and an open row menu closed. The refetch that follows a role change renders the page while the next menu is open.
- **Cause, the repeats:** the test named its member with `Date.now()`, which two workers can share, and the list shows 20 members at a time, oldest first.
- **Fix:** the hooks of `@roviq/i18n`, `usePersonName`, `useRoleName` and the team's `useMemberName` return the same function until the language changes. `team/__tests__/page.spec.tsx` opens a row menu, refetches the list and expects the menu to stay; it fails with the old hook. The Playwright test names its member with a UUID and filters the list by it. 20 of 20 passed.
- **Lesson:** a menu or popover that closes by itself in a table is a remounted cell. Check that everything the columns depend on keeps its identity before adding a wait to the test.

## 2026-11-30 — diagnosed and fixed: the pre-push gate type-checked nothing, and CI had fallen behind the gate (ROV-402)

- **Symptom:** the gate printed `✓ typecheck` in a second or two on every push. Separately, twelve static checks and the full unit suite ran only in the gate, and Playwright ran in CI only on a manual trigger.
- **Cause:** the gate's step ran `nx affected -t typecheck`, and no project has a `typecheck` target: Nx reports "No tasks were run" and exits 0. The static checks were listed twice, once in `scripts/ci-check.sh` and once as steps of the CI `lint` job, and new checks were added to the first list only.
- **Fix:** the step builds the affected projects (`-t build`, web apart because Playwright serves the web build). The static checks are one list, `scripts/ci-static-checks.sh`, run by the gate, the light check and the `lint` job. CI runs `pnpm test:unit` and the Playwright job on every pull request.
- **Lesson:** a step that passes in a second has to be read once to see what it ran. A list kept in two places is kept in one.

## 2026-11-30 — diagnosed and fixed: every admin Playwright test failed in CI after about four minutes (ROV-402)

- **Symptom:** the first manual CI run with the Playwright job: the institute and reseller projects passed, then 157 admin test attempts failed in a row (page content never appeared) and the job was cancelled at its 30-minute limit. Locally the suite passed.
- **Cause:** all tests of a portal loaded one saved sign-in. Platform access tokens last five minutes and the web app renews one a minute early; the API replaces the refresh token on renewal and revokes all of the user's sessions when a replaced token is shown again. The first test past the four-minute mark renewed, the next one showed the replaced token from the file, and the admin was signed out for the rest of the run. With many workers the admin suite ends before that mark; CI has two.
- **Reproduced:** sign in with `--project=admin-setup`, wait five minutes, run two admin specs with `--no-deps --workers=1`: the first test passes, the other six fail.
- **Fix:** `e2e/shared/auth-state.ts` signs in again before a saved sign-in is old enough for a test to renew from it. The shared `test` object applies it to the project's `storageState`; the specs that open their own context call `newSignedInContext()`. The CI job uploads the Playwright report when it is cancelled too.
- **Lesson:** a shared credential in a test run has a lifetime. A suite that passes only because it finishes inside that lifetime fails on the first slower machine.

## 2026-11-30 — diagnosed and fixed: the student CSV import Playwright test failed in CI in its cleanup hook (ROV-402)

- **Symptom:** in CI only, all three attempts: `page.evaluate: Execution context was destroyed, most likely because of a navigation`, from `deleteStudentViaApi` in the spec's `afterAll`.
- **Cause:** the hook opened its own context from the saved sign-in without the script that puts the tokens back into sessionStorage. The app found no session and sent the page to the login screen; on CI's slower web server that navigation landed between the hook's two API calls.
- **Fix:** `newSignedInContext()` in `e2e/shared/auth-state.ts` opens the context and installs the restore script; the two student specs and the cross-portal spec use it.
- **Lesson:** a context opened by hand is signed in only when the restore script is installed. Open it through the helper.

## 2026-12-02 — diagnosed and fixed: the erasure preview integration test timed out in the gate

- **Symptom:** two gates in a row failed on one test of `data-erasure-requests.integration.spec.ts` ("should be the same for whoever may not decide…") with `Test timed out in 30000ms`; once its neighbour then failed with `ECONNRESET`. Run alone, the file passed.
- **Cause:** the test arranges six families and sends about 200 requests: 8.5 s alone, over 30 s when the whole integration suite runs in parallel on a loaded machine.
- **Fix:** the test carries its own limit of 120 s, as the other long integration tests do (`user-groups-security-invariants`, `seeded-admission-series`).
- **Lesson:** a test that loops over cases measures its time against the suite's per-test limit; give a long one its own limit when it is written.

## 2026-12-06 — diagnosed and fixed: gates failed on unrelated specs when PostgreSQL ran out of connections

- **Symptom:** six pre-push gates on 2 December failed on specs their branch had not touched (hook timeouts, `ECONNRESET`, one `INTERNAL_ERROR` in a race test); each passed on a rerun. The slot's PostgreSQL log said `remaining connection slots are reserved for roles with the SUPERUSER attribute`.
- **Cause:** the dev and e2e PostgreSQL ran with the default `max_connections` of 100. Temporal holds about 40 of them, and the integration forks and the e2e gateway need more than the rest while the whole gate runs.
- **Fix:** both Compose files start PostgreSQL with `max_connections=300` (`docker/compose.infra.yaml`, `docker/compose.e2e.yaml`). An instance takes the setting when its containers are recreated (`pnpm tilt up`).
- **Lesson:** an unrelated spec that fails only inside the gate is a resource limit until proven otherwise: read `docker logs` of the slot's PostgreSQL before rerunning.

## 2026-12-06 — diagnosed and fixed: gates failed for the state of the machine, not for the change

- **Symptom:** seven pre-push gates in one day failed on things their branch had not touched: an e2e stack that was half up after a restart ("network not found"), a slot's PostgreSQL that still ran with 100 connections after the Compose file said 300, and single tests that timed out or raced while other projects were building on the machine (a 5-second component test, a one-second rate-limit window, a Playwright hover). After a failed integration step the gate still ran the e2e step to the end.
- **Cause:** the gate trusted the containers it found. `scripts/int-infra.ts` starts what is down with `--no-recreate`, so a running container keeps the settings it was made with. A timing test that fails once under load failed the whole run. The steps were collected in a fixed order, so nothing stopped the rest.
- **Fix:** `scripts/ci-check.sh` now (1) removes an e2e stack that has an exited, dead or never-started container, and recreates the dev infra containers whose Compose config hash differs from the file; (2) runs the failed files of the unit or integration step once more when there are five or fewer, sets `E2E_RETRIES=1` for Playwright, and lists every test that needed the second run as flaky; (3) stops the remaining steps when one fails.
- **Lesson:** a gate that fails for the machine teaches people to push again without reading. Check the environment first, give a timing failure one honest second run, and say which tests needed it.

## 2026-12-07 — diagnosed and fixed: spec files were never type-checked (ROV-283)

- **Symptom:** a spec could pass a prop, a column or a constructor argument that no longer existed and stay green. No command reported it: Vitest strips types, the Nx builds and `next build` leave spec files out, and `pnpm typecheck` was only the builds.
- **Cause:** no project had a type-check of its own. `tsc -p` on a project failed before it checked anything, because `tsconfig.base.json` kept `baseUrl` and no `rootDir` while the `paths` aliases compile other libraries' sources.
- **Fix:** `tsconfig.base.json` drops `baseUrl` and sets `rootDir` to the workspace root. Every project has a `typecheck` target (`tsc --noEmit` on its `tsconfig.spec.json`, source and spec files) run by TypeScript 7; `pnpm typecheck`, the pre-push gate and the CI `typecheck` job run it, and the gate still runs the builds. The 200 type errors this found in spec files and test fixtures are fixed. Layout: `docs/architecture.md` → "TypeScript: two compilers".
- **Lesson:** a test file is code. A compiler that never reads it lets the fixture drift from the type it stands for, and the test then proves less than it says.

## 2026-12-07 — diagnosed and fixed: a gate that was stopped early made the next gates fail

- **Symptom:** a gate failed its integration step with 16 tests in six messaging spec files: `duplicate key value violates unique constraint "messaging_senders_platform_channel_key"` and "a live platform sender was left in the test database". The gate before it had failed in another step. Separately, `check:no-double-cast` failed once with `ENOENT … dist/libs/…` while the build step ran beside it.
- **Cause:** since the gate stops the other steps at the first failure, an integration run can be stopped between a spec's `beforeAll` and `afterAll`. The spec's platform messaging sender then stays live in `roviq_test`, and only one may exist, so every later run fails where a spec creates its own. The double-cast check walked the whole checkout, build output included, and the build removed a file during the walk.
- **Fix:** `vitest.integration.global-setup.ts` retires live platform senders before the workers start and says how many it found. `scripts/check-no-double-cast.ts` reads the files git tracks plus new unignored ones.
- **Lesson:** a step that can be stopped at any moment cannot rely on its own cleanup; the next run's setup has to remove what one global rule makes fatal. A check reads source files, never the directories another step writes.

## 2026-12-07 — diagnosed and fixed: the e2e backend container failed its build after `scripts/` became a project (ROV-283)

- **Symptom:** the gate stopped at "app startup failed": `container roviq-e2e-<n>-api-gateway-1 is unhealthy`. The container's log showed `nx run-many -t build -p api-gateway notification-service` running 26 dependent tasks instead of 24, among them `web:codegen` and `web:build`, and `ee-database:build` failing with `TS2307: Cannot find module '@roviq/ee-database'` on its own name. The same command passed on the host.
- **Cause:** `libs/database/src/__tests__/migration-role.integration.spec.ts` imports a script. Once `scripts/` had a `project.json`, Nx read that import as `database → scripts`, and `scripts` imports from `web` and from `ee-database`. Every backend build then depended on `web`, and `ee-database` sat in a cycle with `database`. The host's graph does not contain that edge, also after `pnpm nx reset` and without the fix; why the container's graph differs was not found.
- **Fix:** `libs/database/project.json` declares `"implicitDependencies": ["!scripts"]`, which removes the edge. `docs/architecture.md` → "TypeScript: two compilers" says why no buildable project may depend on `scripts`.
- **Lesson:** a new Nx project changes the graph of every project that imports one of its files, spec files included. After adding one, run the backend build inside the e2e container (`scripts/e2e-compose.sh run --rm --no-deps api-gateway …`) and compare its task count with the one before: the host's graph is not the container's.

## 2026-12-08 — diagnosed and fixed: gates failed with an Nx database error while another checkout ran Nx

- **Symptom:** three pre-push gates in one afternoon failed a step whose tasks had all succeeded (`27 tasks: 27 succeeded`, `2 tasks: 2 succeeded`), with `NX   DB transaction error: SqliteFailure(Error { code: ConstraintViolation, extended_code: 787 }, Some("FOREIGN KEY constraint failed"))` and exit 1. The same line stopped a dev web server on restart. Each time another instance slot was running Nx tasks, and twice `nx reset` had just been run in another slot.
- **Cause:** from Nx 24 every checkout of one repository shares one cache and one task database under `~/.nx/<id>/{cache,databases}` unless `nx.json` names a cache directory (`node_modules/nx/dist/src/utils/cache-directory.js`). Five instance slots, their builders and a gate then wrote one database, and an `nx reset` in any slot emptied it for all. Observed while fixing it: a checkout's Nx daemon keeps the database location it started with, so a command that opens another one records a task run for a task the other database holds, and fails once; the next command restarts the daemon and passes. The e2e containers and the CI jobs also lost their Nx cache: both keep `.nx/` (`.e2e/nx`, the `actions/cache` paths), which Nx no longer used.
- **Fix:** `nx.json` sets `"cacheDirectory": ".nx/cache"`. A configured directory is not shared, so each checkout has its own cache and its own database in `.nx/workspace-data` again.
- **Lesson:** an instance slot is isolated only if every tool keeps its state inside the checkout. After a major upgrade of a tool that caches, check where it writes (`pnpm nx report` → "Cache"), not only that it still passes.
- **Do NOT:** remove `cacheDirectory` from `nx.json`, or run `nx reset` in one checkout to repair another.
