# Dependency Updates

How we keep npm dependencies fresh without Renovate, a GitHub App, or any
hosted service — while still getting supply-chain safety (no packages
published <24h ago, no major bumps <7d old) and AI-assisted migration for
major versions.

## TL;DR

```bash
pnpm deps:check                    # see what's eligible
pnpm deps:update                   # apply minors/patches (one commit, preserves on failure)
pnpm deps:upgrade --only=pkg --yes # upgrade one major via Claude Code
```

All three scripts live in [scripts/](../scripts) and share logic via
[scripts/lib/deps.ts](../scripts/lib/deps.ts).

## Why not Renovate?

We tried it. Short version:

- **Renovate-as-a-bot** (hosted GitHub App) works but requires platform
  integration and puts all updates behind PRs you still have to review,
  merge, and rebase. For a fast-moving monorepo this is a lot of churn.
- **Renovate-as-a-CLI** (`--platform=local`) is explicitly meant for testing
  its own config, not for applying updates. Parsing its debug logs to drive
  `pnpm update` is fragile — fields from different packages bleed across
  records (we shipped a version of this and it reported impossible
  downgrades like `@swc/helpers: 1.15.18 → 0.5.21`).
- **Direct npm-registry queries** are simpler, faster, and always correct.
  That's what we do now.

We keep no `renovate.json`, no Renovate GitHub App, no devDependency on
Renovate. The three scripts below replace all of it.

## The three scripts

### `pnpm deps:check` — display only

Queries `pnpm outdated --format json`, then hits the npm registry in
parallel (`https://registry.npmjs.org/<pkg>`) to look up each latest
version's publish time. Buckets the results into:

| Bucket                   | Meaning                                                             |
| ------------------------ | ------------------------------------------------------------------- |
| **Eligible**             | ≥24h old (≥7d for majors). Safe to apply.                           |
| **Too new, wait**        | Exists on npm but below the minimum age — supply-chain safety hold. |
| **Publish time unknown** | Registry didn't return a `time` entry. Rare, but we don't guess.    |

A **major** is a higher major version, or below 1.0 a higher minor (`0.1` to `0.3`): semver lets
both break, so both wait seven days and go through `deps:upgrade`, never through `deps:update`.

These packages are held back on purpose, each by its range in `package.json`:

- `@tanstack/react-form` stays on 1.31 (`~1.31.0`): from 1.32.0 on, a field in array mode does not
  render again after `form.reset()` changes its rows, so the rows do not appear
  (`institute-config-tab.spec.tsx` catches it). It is a defect of the library, reported upstream
  as TanStack/form issue 2228 with a fix proposed in pull request 2243; take the release that
  contains it.
- The `@graphql-codegen/*` packages stay on their current majors: the next ones refuse a
  document that puts a field list into the query text with `${…}` (44 documents in `apps/web`
  do); those documents have to use GraphQL fragments first.
- `graphql` stays on 16: Apollo Server 5 accepts no other major.
- The `@opentelemetry/*` packages move together, as one generation: the SDK, the exporters and
  the auto-instrumentations of one release line, with the `@opentelemetry/api` version that line
  names as its peer. A mix installs and passes every test, because tests run with telemetry off.
  `@opentelemetry/core` is listed in the root `package.json` although no file imports it: the
  auto-instrumentations need it as a peer. Some packages of the 0.302 line still depend on the
  previous core themselves, and the payment provider's SDK brings an older API for its own
  unused reporting, so the lockfile holds more than one version of each; what must stay single
  is the `@opentelemetry/api` that the application code and the SDK use. After a bump, send a
  span and a metric through `startTelemetry()` to a collector and read them back: no test does.

Output is human-readable: colour-coded, padded columns, MAJOR tags, age
("2d old", "26h old"), and a footer that hints at the next command to run.

No side effects. Safe to run any time, even on a dirty tree.

### `pnpm deps:update` — minors + patches, one commit

Applies every **non-major** eligible update in a single commit. The contract:

1. **Refuse to run unless the git working tree is completely clean**
   (tracked _and_ untracked). Every run records the starting HEAD so you
   always know where to roll back to if something goes sideways.
2. Query eligibility, filter to `!isMajor`.
3. Validate every `<pkg>@<version>` spec against a strict regex before
   handing anything to `pnpm update`.
4. Record `preSha = HEAD`.
5. Run `pnpm update -r <spec1> <spec2> ...`
6. If the update produced no file changes, exit cleanly (nothing to commit).
7. Run, in order:
   - `pnpm lint:fix`
   - `pnpm typecheck` (every project with its spec files)
   - `pnpm build` (`nx run-many -t build`, uses NX cache)
   - `pnpm test` (unit + integration)
8. On **any** failure → **preserve the working tree as-is**, print the
   dirty paths + `preSha` rollback hint, exit 1. The script never
   auto-rollbacks; a half-bumped tree is often easier to bisect than a
   clean slate.
9. On success → `git add -u && git commit -m "chore(deps): bump N packages (minor/patch)\n\n- pkgA: x → y\n- pkgB: x → y\n..."`.

**Why semver justifies batching minors/patches into one commit:** by the
semver contract, minor releases are backwards-compatible feature additions
and patch releases are backwards-compatible bug fixes. If they break your
tests, the publisher violated semver and it's on them — one commit or
sixty, the failure mode is the same. Batching is a material win for signal
density in `git log`.

**Flags:**

```bash
pnpm deps:update               # full run
pnpm deps:update --dry-run     # list what would be applied, exit (skips clean-tree gate)
pnpm deps:update --skip-tests  # apply + lint:fix + typecheck only; skip the test suite
```

Use `--skip-tests` sparingly. It exists for the case where the test suite
is known-broken for unrelated reasons and you want to land the bumps
anyway, with a follow-up `pnpm test` run by hand.

### `pnpm deps:upgrade` — majors, via Claude Code

For each eligible **major** update, we spawn a headless Claude Code session
(`claude -p "<prompt>"`) that researches the changelog, applies the bump,
migrates breaking changes, runs the test suite, and commits — or halts
the loop and leaves the work in place for manual inspection.

**Why AI for majors specifically:** minors/patches can be auto-applied
because tests are the contract. Majors require reading a changelog,
understanding what broke, and rewriting call sites. That's judgment work
that's tedious for humans but well-suited to an LLM that already has the
repo conventions loaded via `CLAUDE.md`.

**Loop shape (per package):**

1. Assert git clean.
2. `preSha = git rev-parse HEAD`.
3. Fetch the package's repo URL from `registry.npmjs.org/<pkg>`
   (`repository.url` → normalised to https).
4. Build a prompt that tells Claude:
   - What to upgrade (pkg, from, to)
   - Where to find the changelog (repo URL + context7 MCP)
   - The exact steps: research → `pnpm add` → grep usages → migrate → verify → commit
   - The commit-message format (lowercase header, ≤100 chars for commitlint)
   - Hard rules: no push, no amend, no `--no-verify`, no weakening tests, no
     proceeding past failure, no unrelated changes
5. Spawn `claude -p <prompt> --permission-mode acceptEdits --max-budget-usd <N> --output-format stream-json --verbose`. We parse the event stream line-by-line and pretty-print tool uses, tool results, text blocks, and the final cost summary as Claude works — no blob-at-the-end dump.
6. After Claude exits:
   - Exit code `-1` (`claude` CLI not on PATH) → print error and halt.
   - Exit code non-zero → **preserve the tree**, print preSha hint, halt the loop.
   - Exit 0 but `HEAD` didn't advance → **preserve** any uncommitted changes, halt.
   - Exit 0 and new commit doesn't touch `package.json`/`pnpm-lock.yaml` →
     **preserve** the misfire commit, halt.
   - Otherwise → success, move to next package.
7. At the end, print a summary: succeeded, failed (with reasons), and any
   packages skipped because the loop halted. Exit non-zero if any failed.

**The "halt on first failure, don't rollback" rule is deliberate.** A
half-done major upgrade (say, Claude migrated 180 of 200 call sites before
hitting an unfamiliar error) is valuable WIP. `git reset --hard` throws
that away. Instead we leave everything on disk so the human can: inspect
what Claude did, pick up where it left off, or manually roll back via the
printed `git reset --hard <preSha> && git clean -fd` hint. The next run
of `pnpm deps:upgrade` will refuse to start because of the clean-tree
gate — the user must resolve the dirty state first (commit, reset, or
stash) before retrying.

**Upgrade order** (sorted by `sortMajors()` in
[scripts/deps-upgrade.ts](../scripts/deps-upgrade.ts)):

1. Everything else (alphabetical)
2. `@types/*` packages
3. `typescript` and `typescript-7` — always last (the two packages:
   `docs/architecture.md` → "TypeScript: two compilers")

Rationale: upgrading `typescript` first would trip on old `@types/*` that
haven't been bumped. Upgrading `@types/*` first gives TS the latest
definitions to type-check against. And TS itself is the widest blast
radius, so we defer it until everything else is stable.

**Flags:**

```bash
pnpm deps:upgrade                              # dry run: list majors, show changelog URLs, exit
pnpm deps:upgrade --yes                        # dispatch the full loop
pnpm deps:upgrade --only=typescript --yes      # restrict to one package
pnpm deps:upgrade --yes --budget=15            # raise per-package budget cap (default: $10)
```

The default `$10/package` cap is a safety net, not an estimate. Most
straightforward major bumps (no call-site changes) finish well under $1.
A gnarly one with lots of migration may approach the cap. Raise it with
`--budget=` if you're upgrading something invasive like React or NestJS.

## Safety invariants

Both `deps:update` and `deps:upgrade` maintain the same invariants:

| Invariant                              | Enforced by                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| Working tree clean **before** apply    | `git status --porcelain` must be empty at start                                    |
| No partial failures **committed**      | On failure we halt without committing the broken state                             |
| Failure **preserves** the working tree | No auto-rollback — human decides what to keep                                      |
| Manual rollback is always available    | `preSha` is printed on every failure: `git reset --hard <preSha> && git clean -fd` |
| Only valid package specs run           | Strict regex in `isValidSpec()` before child-process exit                          |
| Dry run is always safe                 | `--dry-run` skips the clean-tree gate and makes zero mutations                     |

For `deps:upgrade` specifically, we have one extra check: the new commit
must actually touch `package.json` or `pnpm-lock.yaml`. If Claude's
commit doesn't include either, we treat it as a misfire and halt the
loop with the misfire commit preserved — the user can inspect it, amend
it, or reset past it.

## When to use what

| Situation                                            | Command                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| Friday afternoon, want to see what's piled up        | `pnpm deps:check`                                                        |
| Routine weekly bump of everything safe               | `pnpm deps:update`                                                       |
| One specific major bump you want AI help with        | `pnpm deps:upgrade --only=<pkg> --yes`                                   |
| Clearing out all eligible majors                     | `pnpm deps:upgrade --yes` (prefer `--only` one at a time)                |
| Supply-chain incident — need a bump younger than 24h | Temporarily lower `MIN_AGE_MS` in `scripts/lib/deps.ts` or do it by hand |
| CI / Renovate bot style nightly PR                   | **Not supported.** This is a local-only workflow by design.              |

## Tuning

All knobs live in [scripts/lib/deps.ts](../scripts/lib/deps.ts):

```ts
export const MIN_AGE_MS = 24 * 60 * 60 * 1000; // non-major minimum
export const MAJOR_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000; // major minimum
```

Change them if your threat model differs. 24h / 7d is the trade-off we
picked: long enough that most supply-chain incidents have been flagged
and pulled, short enough that we're not sitting on months-old bumps.

The upgrade order weights live in `sortMajors()` in
[scripts/deps-upgrade.ts](../scripts/deps-upgrade.ts). Add more weights if
you discover another package family that needs to go last.

The Claude prompt template lives in `buildPrompt()` in the same file.
Tweak it if you find the default instructions are too loose or too rigid
for your codebase — the hard rules (no push, no amend, no weakening tests)
should stay, but the research/verify steps are fair game to adjust.

## Failure modes and how to debug them

**Failures never auto-rollback.** Every failure path prints the `preSha`
so you can roll back manually with `git reset --hard <preSha> && git clean -fd`
if you don't want to salvage the partial work.

### "Git working tree is not clean"

Expected at the start of a run. Commit, stash, or manually `git reset --hard`
before retrying. If you saw this after a previous failed run, inspect the
dirty state — it's WIP from that run.

### `pnpm update` fails (during `deps:update`)

Printed live. Usually a peer-dep conflict or a pre-existing lockfile
corruption. Lockfile may be partially updated; `preSha` is printed so
you can reset if you want a clean slate, or fix the conflict manually
and re-run.

### `lint:fix` / `typecheck` / `test` fails after update

The bump broke something. All 63 (or however many) bumps are still on
disk. Options:

1. **Bisect in place** — `pnpm update <package>@<old-version>` one at a time to find the culprit, then commit the safe subset.
2. **Reset and retry** — `git reset --hard <preSha> && git clean -fd`, then pin the suspected culprit in `package.json` and re-run `pnpm deps:update`.
3. **File an upstream issue** if it's clearly a semver violation.

### `claude` CLI not found

Exit code `-1`. Install Claude Code and make sure `claude --version`
works. No state was touched — no rollback needed.

### Claude exits 0 but nothing was committed

Detected by `preSha === postSha`. Common causes: Claude decided the
upgrade was too risky mid-session, hit the budget cap, or rolled back
its own work before exiting. Claude may have left uncommitted changes
in the tree — inspect with `git status` and `git diff`. Either salvage
the partial work or reset with `git reset --hard <preSha> && git clean -fd`.

### Claude committed the wrong thing

Detected by the new commit not touching `package.json` or
`pnpm-lock.yaml`. The misfire commit is **left in the history** — the
script does not rewrite it. Options: `git reset --soft HEAD~1` to uncommit
and inspect the staged diff, `git reset --hard HEAD~1` to throw it away,
or `git revert HEAD`. If it keeps happening, the prompt in `buildPrompt()`
needs tightening.

### 63 minors applied in one commit, one of them breaks prod a week later

You broke the rule. Semver said it was safe; the publisher lied. This
is why we have the test suite running pre-push — if the test suite
didn't catch it, add a test that does. `git revert` the bump commit,
then pin the culprit in `package.json` and re-run `deps:update`.

## What this isn't

- **A PR-based workflow.** No bot opens PRs. Bumps land on your current
  branch. Use normal git discipline (branch off main, don't bump on
  feature branches with unrelated work).
- **A vulnerability scanner.** The scripts above do not read advisories;
  `pnpm check:audit` does (see "Security advisories" below).
- **A lockfile maintainer.** No equivalent of Renovate's weekly lockfile
  maintenance job. Run `pnpm install` periodically to catch lockfile
  drift.
- **Cross-repo.** Each repo has its own `scripts/deps-*.ts`. Copy the
  three scripts + the lib file to bootstrap a new repo.

## Unused and unlisted packages

`pnpm check:unused` (knip, configured in [knip.ts](../knip.ts)) runs in the pre-push gate and
in CI with the static checks. It fails on a package in a `package.json` that no source file,
config or script uses, and on a package that is imported but not listed.

- A package it cannot see being used (named only in a string, a peer another package needs, a
  command) goes in `ignoreDependencies` in `knip.ts`. The current entries: the Express 5
  integration Apollo needs as a peer, `pino-pretty` (a transport named in a string), the PostCSS
  and Tailwind plugin named in `apps/web/postcss.config.mjs`, `lint-staged` (run by the commit
  hook), `tslib` (the helpers of compiled output), `typescript-7` (the `tsc` command) and
  `axios`: the payments library lists it too, but the built apps run from `dist/`, where Node
  finds a library's packages only in the root `node_modules`. One entry is scoped to a workspace:
  `@roviq/i18n` in `libs/frontend/graphql`, imported only by the generated types knip skips.
- Every workspace package (`docs/architecture.md` → "Libraries") is a knip workspace with its own
  entry files in `knip.ts`. Knip reads a stylesheet only in a workspace that lists Tailwind, so
  `knip.ts` carries a small CSS compiler: the web app's stylesheet reaches the Tailwind packages
  the root lists.
- `pnpm knip` prints the full report, which also lists unused files and exports. That part is not
  a gate.

## Security advisories

`pnpm check:audit` ([scripts/check-audit.ts](../scripts/check-audit.ts)) runs in the pre-push
gate. It reads `pnpm audit --prod`: the packages under `dependencies` in the root
`package.json` and everything they pull in. Development tools under `devDependencies` are left
out. It fails when:

- a high or critical advisory is reported and no statement in
  [vex/openvex.json](../vex/openvex.json) covers it for the installed version;
- a statement is malformed, is due for review (90 days after its `last_updated`, or its
  `timestamp`), or names a package version the lockfile no longer holds;
- `pnpm.overrides` in `package.json` has an entry without its reason in `OVERRIDE_REASONS`, or a
  reason names an override that is gone (`package.json` cannot hold comments, so the reasons
  live in the script).

The check needs the npm registry. When `pnpm audit` cannot read the advisory list (offline, the
registry down) the check fails with that message; it never passes without a report. Run it
again once the registry answers.

Moderate and low advisories do not fail the check. Read them with `pnpm audit --prod` and
handle them in the same order when a fix is cheap.

`vex/openvex.json` is the one list of advisories that are reported and do not affect Roviq.
Its format, what a statement must hold and how a scanner uses it: [vex/README.md](../vex/README.md).

`xlsx` is installed from its publisher's own tarball (the URL in `package.json`), because the
npm registry has no release after 0.18.5. The lockfile pins the tarball's hash. `pnpm deps:check`
does not see new releases of it: read <https://cdn.sheetjs.com/> and change the URL.

### What to do with a new advisory

Work out the facts first: the dependency path (`pnpm why <package>`), whether the package is
loaded at run time (an import in the app, or a parent that requires it), and whether the
advisory's code path is reached by how the app uses the parent. Write "unknown" when the
advisory does not say enough; do not assume a path is unreachable. Then, in this order:

1. **Remove** the dependency when nothing uses it. A parent's optional or unwanted peer is
   removed with an override set to `"-"` (`"parent>package": "-"`).
2. **Upgrade the direct dependency** to a fixed version within its major.
3. **Upgrade the parent** that pulls the vulnerable package. When the parent's own range
   already allows a fixed version, only the lockfile is stale: add a temporary override
   (`"package@1": "^1.2.3"`), run `pnpm install`, remove the override and run `pnpm install`
   again. The fixed version stays in the lockfile because the parent's range allows it. A
   package that is in the tree only as a peer pnpm installed by itself (`eslint`, through
   `@nx/eslint`) keeps its locked version under an override: add it as a direct dependency at
   the fixed version (`pnpm add -wD <package>@<range>`), then remove it again.
4. **Override** the transitive version (`"parent>package": "^x.y.z"`) only when the parent has
   no fixed release in its major. Add the reason with the advisory id to `OVERRIDE_REASONS`.
5. **Record a statement** in `vex/openvex.json` only for what cannot be fixed without a
   framework major or an owner decision, and only when the code shows the advisory does not
   affect Roviq: the status, a justification and an impact statement that names the code path
   and why it is not reached. An advisory that does affect Roviq, or whose reach is unknown,
   has no statement: it is fixed or taken to the owner.
6. **Dismiss the Dependabot alert** on GitHub once the statement is merged: reason "vulnerable
   code is not actually used", with a comment that names the statement. Dependabot does not
   read the file. An alert that a fix closes needs nothing.

A major version of a framework (NestJS, Next.js, Drizzle, Apollo, React) is not bumped to clear
an advisory without the owner's decision. After each change run `pnpm install` and read the
lockfile diff: it should change only the packages you meant to change.

## File reference

- [scripts/lib/deps.ts](../scripts/lib/deps.ts) — shared eligibility logic, types, colour helpers
- [scripts/deps-check.ts](../scripts/deps-check.ts) — display-only CLI
- [scripts/deps-update.ts](../scripts/deps-update.ts) — minors/patches apply loop
- [scripts/deps-upgrade.ts](../scripts/deps-upgrade.ts) — major upgrade loop via Claude Code
- [scripts/check-audit.ts](../scripts/check-audit.ts) — the advisory gate and the override reasons
- [vex/openvex.json](../vex/openvex.json) — the advisories that are reported and do not affect Roviq
- [package.json](../package.json) — `deps:check` / `deps:update` / `deps:upgrade` scripts
