#!/usr/bin/env bash
# Metrópolis AI Software Factory — Strict Verification Harness
# Usage: ./scripts/factory-check.sh [--strict]
set -uo pipefail

STRICT=0
for arg in "$@"; do
  case "$arg" in
    --strict)
      STRICT=1
      ;;
    -h|--help)
      echo "Usage: $0 [--strict]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $0 [--strict]" >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${REPO_ROOT}"

GATES=(
  "ip-guard|npm run ip-guard"
  "typecheck|npm run typecheck"
  "test|npm test"
  "build|npm run build"
)

RESULTS=()
FAILED=0
START_TOTAL=$(date +%s)

echo "================================================================"
echo "  Metrópolis Factory Verification Harness (strict=${STRICT})"
echo "================================================================"
echo ""

for entry in "${GATES[@]}"; do
  NAME="${entry%%|*}"
  CMD="${entry#*|}"
  START_GATE=$(date +%s)

  echo ">>> [${NAME}] Running: ${CMD}"
  if bash -c "${CMD}"; then
    ELAPSED=$(( $(date +%s) - START_GATE ))
    echo "<<< [${NAME}] PASS (${ELAPSED}s)"
    RESULTS+=("PASS|${NAME}|${ELAPSED}s")
  else
    EXIT_CODE=$?
    ELAPSED=$(( $(date +%s) - START_GATE ))
    echo "<<< [${NAME}] FAIL (exit ${EXIT_CODE}, ${ELAPSED}s)"
    RESULTS+=("FAIL|${NAME}|${ELAPSED}s (exit ${EXIT_CODE})")
    FAILED=1
  fi
  echo ""
done

TOTAL_ELAPSED=$(( $(date +%s) - START_TOTAL ))

echo "----------------------------------------------------------------"
echo "  Verification Summary (${TOTAL_ELAPSED}s total)"
echo "----------------------------------------------------------------"
for row in "${RESULTS[@]}"; do
  IFS='|' read -r STATUS NAME DETAIL <<< "${row}"
  printf "  %-6s %-12s %s\n" "${STATUS}" "${NAME}" "${DETAIL}"
done
echo "----------------------------------------------------------------"

if [[ "${FAILED}" -ne 0 ]]; then
  echo "  RESULT: FAILED — one or more gates did not pass."
  echo "================================================================"
  exit 1
fi

echo "  RESULT: PASS — all verification gates succeeded."
echo "================================================================"
exit 0
