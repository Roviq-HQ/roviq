#!/usr/bin/env bash
# The light pre-push check, for a machine that does not run the full gate: Biome and the static
# checks that need no Docker. One process at a time, so it fits a machine with little memory
# (figures: docs/testing.md → "CI and pre-push"). CI runs the suites on the pull request.
#
# Full gate on this machine instead:  git config roviq.gate full
# Bypass:  SKIP_PREPUSH=1 git push   |   HUSKY=0 git push   |   git push --no-verify

set -euo pipefail

log() { printf '[ci:light] %s\n' "$*"; }

if [[ "${SKIP_PREPUSH:-0}" == "1" || "${HUSKY:-}" == "0" ]]; then
  log "skipped via env var"; exit 0
fi

start=$SECONDS
log "lint"
pnpm -s lint
log "static checks"
bash scripts/ci-static-checks.sh --light
log "✓ passed in $((SECONDS - start))s. Type-check, tests and e2e run in CI on the pull request."
log "  To run them here before every push: git config roviq.gate full"
