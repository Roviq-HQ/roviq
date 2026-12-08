#!/usr/bin/env bash
# The static checks, in one list. The pre-push gate (scripts/ci-check.sh), the light check
# (scripts/ci-light.sh) and the CI lint job all run this file, so none of them can fall behind.
#
#   scripts/ci-static-checks.sh           every check
#   scripts/ci-static-checks.sh --light   without the checks that start a Docker container

set -euo pipefail

light=0
[[ "${1:-}" == "--light" ]] && light=1

checks=(
  check:migration-chain
  check:migration-statements
  check:live-views
  check:live-views-coverage
  check:rls-coverage
  check:tenant-foreign-keys
  check:select-columns
  check:testids
  check:field-help
  check:form-errors
  check:scope-hrefs
  check:no-double-cast
  check:db-drift
  check:synthetic-context-usage
  check:workspace-packages
  check:admin-context-reach
  check:direct-nats-emit
  check:store-keys
  check:log-messages
  check:audit
  check:unused
  check:service-db-access
  check:event-handlers
  check:docs
  test:check-integration
  test:check-dates
  test:check-skips
)
# Builds an empty PostgreSQL in a throwaway container.
docker_checks=(check:migrations)

(( light )) || checks+=("${docker_checks[@]}")

in_actions=0
[[ "${GITHUB_ACTIONS:-}" == "true" ]] && in_actions=1

for check in "${checks[@]}"; do
  (( in_actions )) && echo "::group::$check"
  if ! pnpm -s "$check"; then
    (( in_actions )) && echo "::endgroup::"
    echo "[static-checks] ✗ $check failed (run it alone: pnpm $check)" >&2
    exit 1
  fi
  (( in_actions )) && echo "::endgroup::"
done
echo "[static-checks] ✓ ${#checks[@]} checks passed"
