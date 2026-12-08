#!/usr/bin/env bash
#
# CI guardrail: every static .skip()/.todo() in a test file must reference an
# issue: #123 (GitHub), or ROV-123 for one made in Linear. Prevents tests from being silently skipped without
# a tracked follow-up.
#
# Only flags STATIC skips where the first argument is a string literal:
#     test.skip('should handle edge case', ...)    ← flagged
#     it.todo('not implemented yet')               ← flagged
#     describe.skip('suite blocked', () => ...)    ← flagged
#
# Allows (does NOT flag):
#   - Runtime conditional skips:   test.skip(rowCount === 0, 'no seeded data')
#   - Multi-line skip openings:    test.skip(  ← first arg on next line
#   - Any line containing #123 or ROV-123
#   - Comment lines (JSDoc `*`, single-line `//`)
#

set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

ORPHANED="$(grep -Prn --include='*.spec.ts' --include='*.spec.tsx' \
                    --include='*.e2e.spec.ts' --include='*.api-e2e.spec.ts' \
                    --include='*.integration.spec.ts' \
  '\.(skip|todo)\s*\(' \
  apps/ libs/ ee/ e2e/ 2>/dev/null \
  | grep -v '/node_modules/' \
  | grep -Pv ':\s*\*' \
  | grep -Pv ':\s*//' \
  | grep -Pv '\.(skip|todo)\s*\(\s*$' \
  | grep -Pv '\.(skip|todo)\s*\([^'\''"`]+,' \
  | grep -Pv '(ROV-[0-9]+|#[0-9]+\b)' \
  || true)"

if [ -n "$ORPHANED" ]; then
  echo "Found skipped/todo tests without an issue reference (#123, or ROV-123):"
  echo ""
  echo "$ORPHANED"
  echo ""
  echo "Every static .skip()/.todo() must reference its GitHub issue (#123)."
  echo "Example:"
  echo "    it.skip('handles edge case — #234: blocked by auth refactor')"
  echo "    describe.skip('TC clearance (#232 — workflow worker missing)', ...)"
  echo ""
  echo "Runtime conditional skips like test.skip(condition, 'reason') are allowed."
  exit 1
fi

echo "OK: no orphaned .skip/.todo found."
