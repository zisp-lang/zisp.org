#!/usr/bin/env bash
#
# Write data/ansi.json, which the home page's ansi-test table reads, from the
# ansi-results artifact of a zisp CI run.
#
#   gh run download <run id> --repo zisp-lang/zisp -n ansi-results -D <dir>
#   bin/ansi-results.sh <dir>

set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

(( $# == 1 )) || die "usage: bin/ansi-results.sh <ansi-results directory>"
results="$1"
site="$(cd "$(dirname "$0")/.." && pwd)"

for file in run.txt zisp.txt zisp-compile.txt sbcl.txt clisp.txt; do
  [[ -f "$results/$file" ]] || die "$results/$file not found"
done

field() {
  local value
  value="$(awk -v key="$1" '$1 == key { print $2 }' "$results/run.txt")"
  [[ -n "$value" ]] || die "$results/run.txt has no $1 line"
  echo "$value"
}

row() {
  local label="$1" file="$results/$2" passed ran
  passed="$(grep -c ' pass$' "$file" || true)"
  ran="$(wc -l <"$file" | tr -d ' ')"
  (( ran > 0 )) || die "$file is empty"
  awk -v label="$label" -v passed="$passed" -v ran="$ran" \
    'BEGIN { printf "    {\"name\": \"%s\", \"passed\": %d, \"ran\": %d, \"percent\": \"%.2f\"}", label, passed, ran, 100 * passed / ran }'
}

run="$(field run)"
date="$(field date)"
commit="$(field commit)"

mkdir -p "$site/data"
{
  echo "{"
  echo "  \"run\": \"$run\","
  echo "  \"date\": \"$date\","
  echo "  \"commit\": \"$commit\","
  echo "  \"results\": ["
  row "zisp, interpreted" zisp.txt; echo ","
  row "zisp, compiled" zisp-compile.txt; echo ","
  row "SBCL" sbcl.txt; echo ","
  row "CLISP" clisp.txt; echo
  echo "  ]"
  echo "}"
} >"$site/data/ansi.json"

echo "wrote $site/data/ansi.json"
