#!/usr/bin/env bash
# Unified CI gate. Local: nx affected against origin/main. CI=true: full suite.
#
# Bypass (local only):
#   SKIP_PREPUSH=1 git push   |   HUSKY=0 git push   |   git push --no-verify
#   NX_SKIP_NX_CACHE=true git push  (forces re-execution of cached targets)
#
# Requires bash >= 4.3. Linux default; macOS users: `brew install bash`.

set -euo pipefail
set -m # job control: each child gets its own pgroup so we can kill it cleanly

log() { printf '[ci:check] %s\n' "$*"; }
warn() { printf '[ci:check] WARN: %s\n' "$*" >&2; }

if [[ -z "${BASH_VERSION:-}" ]] \
   || (( BASH_VERSINFO[0] < 4 )) \
   || (( BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] < 3 )); then
  log "ERROR: bash >= 4.3 required (got ${BASH_VERSION:-unknown})"
  exit 1
fi

IS_CI=0
[[ "${CI:-}" == "true" ]] && IS_CI=1

# Target this checkout's e2e stack (docs/infrastructure.md → "Parallel dev instances").
. scripts/instance-env.sh
export E2E_API_PORT="${E2E_API_PORT:-3004}" E2E_NATS_PORT="${E2E_NATS_PORT:-4223}"

if (( ! IS_CI )); then
  if [[ "${SKIP_PREPUSH:-0}" == "1" || "${HUSKY:-}" == "0" ]]; then
    log "skipped via env var"; exit 0
  fi
fi

# ── One run per instance — concurrent runs in a checkout share its roviq_test ─
# Instances have their own databases, ports and build folders, so each locks alone.
LOCK_FD=200
LOCK_FILE="/tmp/roviq-ci-check-${ROVIQ_INSTANCE:-0}.lock"
exec {LOCK_FD}>"$LOCK_FILE" || { log "ERROR: cannot open $LOCK_FILE"; exit 1; }
if ! flock -n "$LOCK_FD"; then
  log "another ci:check is running (lock: $LOCK_FILE) — exiting"
  exit 1
fi

# ── One gate per machine — two at once oversubscribe the CPU and tests time out ─
# A later gate waits its turn here instead of failing; `pnpm ci:queue` shows the holder.
QUEUE_FD=201
QUEUE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/roviq"
QUEUE_FILE="$QUEUE_DIR/ci-check.lock"
QUEUE_HOLDER="$QUEUE_DIR/ci-check.holder"
# The lock is inherited by every process the gate starts. One left behind by a stopped gate
# keeps it, so a waiter that finds the holder gone replaces the lock file instead of waiting on.
queue_holder_pid() { sed -n 's/.*pid \([0-9]*\),.*/\1/p' "$QUEUE_HOLDER" 2>/dev/null; }
if (( ! IS_CI )); then
  mkdir -p "$QUEUE_DIR"
  queue_start=$SECONDS; queue_waited=0; dead_holder=""
  while :; do
    exec {QUEUE_FD}>>"$QUEUE_FILE" || { log "ERROR: cannot open $QUEUE_FILE"; exit 1; }
    if flock -w 20 "$QUEUE_FD"; then
      # Another waiter may have replaced the file while this one waited on the old one.
      [[ "$QUEUE_FILE" -ef "/proc/$$/fd/$QUEUE_FD" ]] && break
      exec {QUEUE_FD}>&-
      continue
    fi
    exec {QUEUE_FD}>&-
    holder=$(cat "$QUEUE_HOLDER" 2>/dev/null || echo unknown)
    if (( ! queue_waited )); then
      log "waiting for the gate already running on this machine: $holder"
      queue_waited=1
    fi
    pid=$(queue_holder_pid)
    if [[ -n "$pid" ]] && ! kill -0 "$pid" 2>/dev/null; then
      # Twice in a row, so a gate that took the lock a moment ago has written its own line.
      if [[ "$dead_holder" == "$holder" ]]; then
        log "that gate is gone (pid $pid) but a process it started still holds the lock:"
        fuser "$QUEUE_FILE" 2>&1 | sed 's/^/  /' || true
        log "taking a new lock; stop the process above if it is not yours to keep"
        rm -f "$QUEUE_FILE"
        dead_holder=""
      else
        dead_holder=$holder
      fi
    else
      dead_holder=""
    fi
  done
  (( queue_waited )) && log "queue free after $((SECONDS - queue_start))s"
  printf 'slot %s, branch %s, pid %s, since %s\n' "${ROVIQ_INSTANCE:-0}" \
    "$(git branch --show-current)" "$$" "$(date +%H:%M:%S)" > "$QUEUE_HOLDER"
fi

# ── Resolve base/head from pre-push stdin or origin/main ────────────────────
# Edge cases per githooks(5): new branch (rsha=zeros), deletion (lsha=zeros or
# lref=='(delete)'), force-push (rsha unreachable), multi-ref, empty stdin,
# detached HEAD.
base=""; head=""
if (( ! IS_CI )); then
  if [[ ! -t 0 ]]; then
    input=$(cat || true)
    if [[ -n "$input" ]]; then
      has_push=0
      while read -r lref lsha rref rsha _rest || [[ -n "${lref:-}" ]]; do
        [[ -z "${lref:-}" ]] && continue
        if [[ "$lref" == "(delete)" || "${lsha:-}" =~ ^0+$ ]]; then continue; fi
        has_push=1
        if [[ -n "${rsha:-}" && ! "$rsha" =~ ^0+$ ]] \
           && git cat-file -e "${rsha}^{commit}" 2>/dev/null; then
          base="$rsha"; break
        fi
      done <<< "$input"
      (( has_push == 0 )) && { log "only deletions in push; skipping"; exit 0; }
    fi
  fi
  if [[ -z "$base" ]]; then
    log "resolving base from origin/main"
    if ! git fetch --no-tags --quiet origin main 2>/dev/null; then
      warn "git fetch origin/main failed; affected set may be stale"
      base_age=$(git log -1 --format='%cr' origin/main 2>/dev/null || echo unknown)
      warn "local origin/main last updated: $base_age"
    fi
    base=$(git merge-base HEAD origin/main 2>/dev/null || git rev-parse HEAD)
  fi
  head=$(git rev-parse HEAD)
  log "mode=affected base=${base:0:10} head=${head:0:10}"

  # ── Does the branch still apply to the latest main? Fails in seconds, not after the suites.
  # A branch behind main needs no rebase unless it conflicts or both sides add a migration
  # (drizzle-kit refuses two migrations generated on the same parent).
  git fetch --no-tags --quiet origin main 2>/dev/null || warn "git fetch origin/main failed"
  if ! git merge-base --is-ancestor origin/main HEAD 2>/dev/null; then
    if ! git merge-tree --write-tree origin/main HEAD > /dev/null 2>&1; then
      log "✗ this branch conflicts with origin/main: rebase on origin/main, then push again"
      exit 1
    fi
    fork=$(git merge-base HEAD origin/main)
    added_migrations() {
      git diff --name-only --diff-filter=A "$fork" "$1" -- libs/database/migrations \
        | grep -c '/migration\.sql$' || true
    }
    if (( $(added_migrations origin/main) > 0 && $(added_migrations HEAD) > 0 )); then
      log "✗ main gained a migration since this branch began, and this branch adds one too."
      log "  Rebase on origin/main and generate this branch's migrations again on top of main's."
      exit 1
    fi
    log "origin/main has moved on, with no conflict and no second migration: no rebase needed"
  fi
else
  log "mode=ci (full suite)"
fi

# ── tmpdir + signal-safe cleanup ────────────────────────────────────────────
tmpdir=$(mktemp -d -t roviq-ci-check.XXXXXX)
cleanup() {
  local rc=$?
  trap - INT TERM EXIT
  local pgs=()
  mapfile -t pgs < <(jobs -pr 2>/dev/null || true)
  if (( ${#pgs[@]} )); then
    # Negative pid = entire process group; covers granchildren (docker compose etc.)
    for pid in "${pgs[@]}"; do
      kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    done
    # Reap before deleting log files they may still be writing to.
    wait 2>/dev/null || true
  fi
  rm -rf "$tmpdir"
  exit "$rc"
}
trap cleanup INT TERM EXIT

# ── Affected list (local only) — drives lint/typecheck/unit decisions ───────
affected=""
if (( ! IS_CI )); then
  set +e
  affected=$(NX_BASE="$base" NX_HEAD="$head" \
    pnpm -s nx show projects --affected --base="$base" --head="$head" \
    2>"$tmpdir/affected.err")
  affected_rc=$?
  set -e
  if (( affected_rc != 0 )); then
    log "✗ nx show projects --affected failed (exit $affected_rc)"
    cat "$tmpdir/affected.err"
    exit 1
  fi
  if [[ -z "$affected" ]]; then
    log "no affected projects — skipping lint/typecheck/unit"
  fi
fi

# Seconds, and it fails what would otherwise fail at the seed step minutes in.
if ! pnpm -s check:migration-chain; then
  log "✗ migration chain forked"
  exit 1
fi

run_typecheck=0; run_unit=0
run_int=1; run_e2e_api=1; run_e2e_ui=1
if (( IS_CI )) || [[ -n "$affected" ]]; then
  run_typecheck=1; run_unit=1
fi

# ── Run only the suites the change can break (local only) ───────────────────
# Shared paths (tooling, the shared lib, dependencies, Docker, scripts) run everything.
# A backend change skips Playwright: a changed GraphQL schema is a web path (the
# committed schema under libs/frontend), and the web type-check catches the rest.
if (( ! IS_CI )); then
  changed=$(git diff --name-only "$base" "$head")
  touches() { grep -qE "$1" <<< "$changed"; }
  shared_re='^(libs/shared/|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|nx\.json|tsconfig|vitest|docker/|scripts/|e2e/shared/|patches/|\.github/)'
  backend_re='^(apps/api-gateway/|apps/notification-service/|libs/backend/|libs/database/|ee/|e2e/api-gateway-e2e/)'
  web_re='^(apps/web/|libs/frontend/|e2e/web-)'
  if ! touches "$shared_re"; then
    touches "$backend_re" || { run_int=0; run_e2e_api=0; }
    touches "$web_re" || run_e2e_ui=0
  fi
  log "suites from the changed paths: integration=$run_int e2e-api=$run_e2e_api e2e-ui=$run_e2e_ui"
fi
run_e2e=$(( run_e2e_api || run_e2e_ui ))
export RUN_E2E_API=$run_e2e_api RUN_E2E_UI=$run_e2e_ui

# ── Preflight: containers a restart or an older Compose file left behind ────
# Seconds here, instead of a suite that fails minutes in for a reason the change did not cause.
if (( run_e2e && ! IS_CI )); then
  # After a restart the e2e containers come back half up, on a network that may be gone.
  e2e_project="${ROVIQ_E2E_COMPOSE_PROJECT:-roviq-e2e}"
  broken=$(docker ps -a --filter "label=com.docker.compose.project=$e2e_project" \
    --filter status=exited --filter status=dead --filter status=created \
    --format '{{.Names}}: {{.Status}}' | grep -v 'Exited (0)' || true)
  if [[ -n "$broken" ]]; then
    log "the e2e stack was left half up; removing it so this run starts it again:"
    sed 's/^/  /' <<< "$broken"
    if ! scripts/e2e-compose.sh down --remove-orphans > "$tmpdir/e2e-down.log" 2>&1; then
      log "✗ could not remove the e2e stack"; cat "$tmpdir/e2e-down.log"; exit 1
    fi
  fi
fi

# The integration suite uses the dev infra, not the e2e stack. Check it now so
# a stopped database fails (or is started) here, not minutes into the run.
if (( run_int && ! IS_CI )); then
  # int-infra.ts starts what is down and leaves what runs alone, so a container made from an
  # older Compose file would keep its old settings: recreate the ones whose config differs.
  infra=(docker compose ${ROVIQ_COMPOSE_PROJECT:+-p "$ROVIQ_COMPOSE_PROJECT"} -f docker/compose.infra.yaml)
  stale=()
  while read -r service want; do
    container=$("${infra[@]}" ps -q "$service" 2>/dev/null || true)
    [[ -n "$container" ]] || continue
    have=$(docker inspect "$container" \
      --format '{{index .Config.Labels "com.docker.compose.config-hash"}}' 2>/dev/null || true)
    [[ "$have" == "$want" ]] || stale+=("$service")
  done < <("${infra[@]}" config --hash 'postgres,redis,nats,nats-test' 2>/dev/null)
  if (( ${#stale[@]} )); then
    log "recreating dev infra made from an older docker/compose.infra.yaml: ${stale[*]}"
    if ! "${infra[@]}" up -d --wait --no-deps "${stale[@]}" > "$tmpdir/infra-recreate.log" 2>&1; then
      log "✗ could not recreate ${stale[*]}"; cat "$tmpdir/infra-recreate.log"; exit 1
    fi
  fi
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/int-infra.ts
fi

# ── Pre-warm: 4-way parallel infra/build, then sequential seed + app start ──
# Phase 1 (parallel): infra containers + backend image build + frontend build.
# Phase 2 (sequential): seed (needs postgres up AND migrate-and-seed image).
# Phase 3 (sequential): start app containers (need built images + seeded DB).
if (( run_e2e )); then
  # Playwright reuses a server already on the e2e web port; one left by an interrupted gate
  # serves an old build (ChunkLoadError, chunks as text/plain). Refuse rather than test it.
  web_port="${E2E_WEB_PORT:-4201}"
  if (( run_e2e_ui && ! IS_CI )) && ss -ltn "sport = :$web_port" | grep -q LISTEN; then
    log "✗ port $web_port (this slot's e2e web server) is already in use, probably by a gate that was stopped:"
    ss -ltnp "sport = :$web_port" | sed 's/^/  /'
    log "  stop that process, then push again"
    exit 1
  fi
  COMPOSE=(scripts/e2e-compose.sh)
  prewarm_start=$SECONDS
  log "phase 1 (parallel): infra start + backend image build + web build"

  wait_setup_service() {
    local container_id exit_code
    container_id=$("${COMPOSE[@]}" ps --all --quiet "$1")
    if [[ -z "$container_id" ]]; then
      log "ERROR: no container found for setup service $1"
      return 1
    fi
    exit_code=$(docker wait "$container_id") || return $?
    if [[ "$exit_code" != "0" ]]; then
      "${COMPOSE[@]}" logs --no-color "$1"
      return "$exit_code"
    fi
  }

  ( "${COMPOSE[@]}" up -d --wait \
        postgres redis nats temporal object-storage mailpit ) > "$tmpdir/infra.log" 2>&1 & infra_pid=$!

  # Stream B: build the shared toolchain image (one image for every backend
  # service, defined on migrate-and-seed; source and node_modules come from
  # the bind mount).
  ( "${COMPOSE[@]}" build migrate-and-seed \
      > "$tmpdir/backend-build.log" 2>&1 ) & build_pid=$!

  # Stream C: frontend build on host. Independent of Docker. Generated GraphQL
  # types are git-ignored and go stale after a rebase or merge, so regenerate
  # them first from the committed schema (CI=true: no gateway needed, as in CI).
  # Only Playwright needs the web build.
  if (( run_e2e_ui )); then
    ( { CI=true pnpm -s codegen \
        && cd apps/web \
        && NEXT_PUBLIC_API_URL="http://localhost:$E2E_API_PORT" \
           pnpm exec next build; } > "$tmpdir/web-build.log" 2>&1 ) & web_pid=$!
  else
    ( : ) & web_pid=$!
  fi

  infra_rc=0; build_rc=0; web_rc=0
  wait "$infra_pid" || infra_rc=$?
  wait "$build_pid" || build_rc=$?
  wait "$web_pid"   || web_rc=$?

  if (( infra_rc != 0 || build_rc != 0 || web_rc != 0 )); then
    (( infra_rc != 0 )) && { log "✗ infra startup failed"; cat "$tmpdir/infra.log"; }
    (( build_rc != 0 )) && { log "✗ backend image build failed"; cat "$tmpdir/backend-build.log"; }
    (( web_rc   != 0 )) && { log "✗ codegen or next build failed"; cat "$tmpdir/web-build.log"; }
    exit 1
  fi

  # Phase 2: seed. Recreate the one-shot, then check its recorded exit code.
  log "phase 2: migrate + seed e2e DB"
  if ! { "${COMPOSE[@]}" up -d --no-deps --force-recreate migrate-and-seed \
         && wait_setup_service migrate-and-seed; } > "$tmpdir/seed.log" 2>&1; then
    log "✗ seed failed"; cat "$tmpdir/seed.log"; exit 1
  fi

  # Phase 3: start app containers. Image built in phase 1 (no --build needed),
  # seed completed in phase 2 (depends_on satisfied). api-gateway builds both
  # apps; notification-service starts once it is healthy. Both are recreated
  # unconditionally: the gate must test the pushed source even if the
  # fingerprint in scripts/e2e-compose.sh misses an input. --no-deps keeps
  # Compose from re-running migrate-and-seed under them.
  log "phase 3: build and start backend apps on the current source"
  if ! { "${COMPOSE[@]}" up -d --wait --no-deps --force-recreate api-gateway \
         && "${COMPOSE[@]}" up -d --wait --no-deps --force-recreate notification-service; } > "$tmpdir/apps.log" 2>&1; then
    log "✗ app startup failed"; cat "$tmpdir/apps.log"; exit 1
  fi

  # Phase 4: GraphQL warmup probe from the host, through the published port.
  log "phase 4: api-gateway GraphQL warmup probe"
  warmup_start=$SECONDS
  warmup_ok=0
  while (( SECONDS - warmup_start < 90 )); do
    if response=$(curl -sf -X POST "http://localhost:$E2E_API_PORT/api/graphql" \
         -H 'Content-Type: application/json' \
         -d '{"query":"{ __typename }"}' \
         --max-time 5 2>/dev/null) \
       && [[ "$response" == *'"Query"'* ]]; then
      warmup_ok=1
      break
    fi
    sleep 1
  done
  if (( ! warmup_ok )); then
    log "✗ api-gateway warmup probe timed out after 90s"
    docker logs "${ROVIQ_E2E_COMPOSE_PROJECT:-roviq-e2e}-api-gateway-1" --tail 40 2>&1 | sed 's/^/  /'
    exit 1
  fi
  log "✓ api-gateway ready ($((SECONDS - warmup_start))s warmup, e2e stack up after $((SECONDS - prewarm_start))s)"
fi

# ── Build Nx invocation prefix for affected/full-suite split ────────────────
if (( IS_CI )); then
  nx_prefix=(pnpm -s nx run-many)
else
  nx_prefix=(pnpm -s nx affected --base="$base" --head="$head")
fi

# ── A failed Vitest step gets one more try at the files that failed (local only) ─
# A test that passes alone was beaten by the load of the parallel run, not by the change. It is
# reported as flaky, never hidden; a file that fails twice fails the gate. More failed files
# than this is a broken change, not a busy machine.
MAX_RERUN_FILES=5
rerun_failed_files() {
  local name=$1 log="$tmpdir/$1.log" line project path
  local -a failed=() projects=() paths=()
  # " FAIL  |unit-dom| apps/web/…/page.spec.tsx > suite > test", colours removed.
  mapfile -t failed < <(sed 's/\x1b\[[0-9;]*m//g' "$log" \
    | sed -nE 's/^ *FAIL +\|([a-z-]+)\| ([^ ]+\.spec\.tsx?)( .*)?$/\1 \2/p' | sort -u)
  (( ${#failed[@]} > 0 && ${#failed[@]} <= MAX_RERUN_FILES )) || return 1
  for line in "${failed[@]}"; do
    project=${line%% *}; path=${line#* }
    [[ " ${projects[*]} " == *" --project $project "* ]] || projects+=(--project "$project")
    paths+=("$path")
  done
  {
    echo "─── $name: one more run of the ${#paths[@]} failed file(s) ───"
    pnpm -s vitest run "${projects[@]}" "${paths[@]}"
  } >> "$log" 2>&1 || return 1
  printf '%s\n' "${paths[@]}" > "$tmpdir/$name.flaky"
}
# Playwright retries a failed test itself and lists it as flaky.
(( IS_CI )) || export E2E_RETRIES=1

# ── Launch suites in parallel (per-suite log isolation; pid array tracks order) ─
declare -a names pids
launch() {
  local name=$1; shift
  (
    if (( ! IS_CI )); then
      export NX_BASE="$base" NX_HEAD="$head"
    fi
    start=$(date +%s)
    if "$@" > "$tmpdir/$name.log" 2>&1; then rc=0; else rc=$?; fi
    if (( rc != 0 && ! IS_CI )) && [[ "$name" == unit || "$name" == int ]]; then
      if rerun_failed_files "$name"; then rc=0; fi
    fi
    end=$(date +%s)
    printf '%s\n' "$((end - start))" > "$tmpdir/$name.dur"
    exit "$rc"
  ) &
  pids+=("$!"); names+=("$name")
}

# Generated GraphQL types are git-ignored: the type-check and the web build read them. Phase 1
# regenerated them when Playwright runs.
if (( run_typecheck && ! run_e2e_ui )) && ! CI=true pnpm -s codegen > "$tmpdir/codegen.log" 2>&1; then
  log "✗ codegen failed"
  cat "$tmpdir/codegen.log"
  exit 1
fi

# Biome (full repo, matches CI's `pnpm lint`) — catches diagnostics the nx eslint target misses.
launch lint pnpm -s lint
# `typecheck` checks every project with its spec files; `build` emits the backend through the
# TypeScript 6 API, which reports its own errors. Web is left out of `build`: with Playwright
# in the run, phase 1 built it and the test server serves that build.
if (( run_typecheck )); then
  launch typecheck "${nx_prefix[@]}" -t typecheck --parallel=3
  launch build "${nx_prefix[@]}" -t build --parallel=3 --exclude=web
  # Nx prints the list one name per line, or as a JSON array when its output is not a terminal.
  if (( ! run_e2e_ui )) && grep -qE '(^|")web("|$)' <<< "$affected"; then
    launch web-build bash -c 'cd apps/web && pnpm exec next build'
  fi
fi
# Full unit suite (vitest unit-node + unit-dom); pre-commit no longer runs it.
# `nx affected -t test` misses apps/web tests (no `test` target; the root vitest
# `tests:test` cache doesn't track apps/web files), so it false-passes. (ROV-265)
(( run_unit )) && launch unit pnpm -s test:unit
(( run_int ))       && launch int       pnpm -s nx run integration-tests:test:int

# e2e-api → e2e-ui run sequentially: they share the e2e stack's roviq_test.
# Wrapped in one launched job so the whole e2e suite executes alongside the
# other parallel jobs without racing them on the DB.
# JetStream drift gate runs first — needs the e2e NATS up but no DB seed,
# fails fast so a stream-config PR doesn't waste a full e2e run before the
# drift becomes the obvious fix.
(( run_e2e )) && launch e2e bash -c 'set -e
  if (( RUN_E2E_API )); then
    NATS_URL="nats://gateway:roviq_nats_gateway_dev@localhost:$E2E_NATS_PORT" pnpm -s check:jetstream-drift
    pnpm -s check:internal-service-auth
    pnpm -s nx run api-gateway-e2e:test-e2e
  fi
  if (( RUN_E2E_UI )); then
    NEXT_PUBLIC_API_URL="http://localhost:$E2E_API_PORT" \
    pnpm -s nx run web-e2e-suite:e2e
  fi'

# Static gates — fast, always run regardless of affected set since they catch global drift.
# The list is scripts/ci-static-checks.sh, shared with the light check and the CI lint job.
launch gates bash scripts/ci-static-checks.sh

# ── Collect results, in the order the steps finish ─────────────────────────
# Locally the first step that fails stops the others: its output is what needs fixing, and
# the rest would hold the machine for minutes more.
overall=0
flaky_report=""
live=("${pids[@]}")
while (( ${#live[@]} )); do
  finished=""
  if wait -n -p finished "${live[@]}"; then rc=0; else rc=$?; fi
  for i in "${!pids[@]}"; do [[ "${pids[$i]}" == "$finished" ]] && break; done
  name=${names[$i]}
  dur=$(cat "$tmpdir/$name.dur" 2>/dev/null || echo "?")
  still=()
  for pid in "${live[@]}"; do [[ "$pid" == "$finished" ]] || still+=("$pid"); done
  live=("${still[@]}")

  if (( rc == 0 )); then
    flaky=""
    if [[ -f "$tmpdir/$name.flaky" ]]; then
      flaky=$(sed 's/^/  /' "$tmpdir/$name.flaky")
    elif [[ "$name" == e2e ]]; then
      flaky=$(sed 's/\x1b\[[0-9;]*m//g' "$tmpdir/$name.log" \
        | sed -nE '/^ +[0-9]+ flaky$/,/^ +[0-9]+ (passed|skipped|did not run)/p' | sed '$d')
    fi
    if [[ -n "$flaky" ]]; then
      log "✓ $name (${dur}s, flaky: failed once, passed when run again)"
      flaky_report+="$name:"$'\n'"$flaky"$'\n'
    else
      log "✓ $name (${dur}s)"
    fi
    continue
  fi

  log "✗ $name (${dur}s, exit=$rc)"
  echo "─── $name output ───"
  cat "$tmpdir/$name.log"
  echo "─── end $name ───"
  overall=1
  if (( ! IS_CI && ${#live[@]} )); then
    for pid in "${live[@]}"; do
      kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    done
    wait "${live[@]}" 2>/dev/null || true
    # Playwright starts its web server detached; left running, the next gate would refuse to start.
    (( run_e2e_ui )) && fuser -k -TERM "${E2E_WEB_PORT:-4201}/tcp" > /dev/null 2>&1 || true
    for pid in "${live[@]}"; do
      for i in "${!pids[@]}"; do [[ "${pids[$i]}" == "$pid" ]] && log "■ ${names[$i]} stopped: $name failed first"; done
    done
    live=()
  fi
done

if [[ -n "$flaky_report" ]]; then
  log "flaky tests (passed on the second run; fix them, they cost a rerun every time):"
  printf '%s' "$flaky_report"
fi

if (( overall != 0 )); then
  log "FAILED — review output above"
  log "emergency bypass (review before pushing): SKIP_PREPUSH=1 git push"
fi

# Remove EXIT trap so cleanup() doesn't run twice with the wrong rc.
trap - INT TERM EXIT
rm -rf "$tmpdir"
exit "$overall"
