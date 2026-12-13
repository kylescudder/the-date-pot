#!/bin/sh
# Runs the webhook receiver tests and fails when any test is skipped, left as a
# todo, cancelled or missing, not only when one fails.
#
# CI runs it in the pinned Node image: sh run-tests.sh (from this folder).
set -eu

# The number of receiver tests. Raise it when adding tests: it catches a test
# file that silently stops collecting tests.
MINIMUM_TESTS=1

results=$(mktemp)
trap 'rm -f "$results"' EXIT
node --test \
  --test-reporter=spec --test-reporter-destination=stdout \
  --test-reporter=tap --test-reporter-destination="$results" \
  server.test.mjs

awk -v minimum="$MINIMUM_TESTS" '
  /^# pass / { passed = $3 }
  /^# (fail|cancelled|skipped|todo) / && $3 > 0 {
    print $3 " test(s) reported as " $2 "." > "/dev/stderr"; bad = 1
  }
  END {
    print "Receiver results: " passed + 0 " passed (minimum " minimum ")."
    if (passed + 0 < minimum) {
      print "Only " passed + 0 " test(s) passed; the suite has at least " minimum "." > "/dev/stderr"
      bad = 1
    }
    exit bad
  }
' "$results"
