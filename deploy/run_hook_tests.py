"""Runs the deployment hook tests and fails when any test is skipped, marked
as an expected failure, or missing, not only when one fails.

Run from the repository root: python3 -B deploy/run_hook_tests.py
"""

import sys
import unittest
from pathlib import Path

# The number of hook tests. Raise it when adding tests: it catches a test file
# that silently stops collecting tests.
MINIMUM_TESTS = 2

here = Path(__file__).resolve().parent
suite = unittest.defaultTestLoader.discover(str(here), pattern="test_*.py")
result = unittest.TextTestRunner(verbosity=2).run(suite)

problems = []
if result.failures or result.errors:
    problems.append(
        f"{len(result.failures) + len(result.errors)} test(s) failed."
    )
if result.skipped:
    problems.append(f"{len(result.skipped)} test(s) were skipped.")
if result.expectedFailures or result.unexpectedSuccesses:
    problems.append("Tests must not be marked as expected failures.")
if result.testsRun < MINIMUM_TESTS:
    problems.append(
        f"Only {result.testsRun} test(s) ran; the suite has at least "
        f"{MINIMUM_TESTS}."
    )
for problem in problems:
    print(problem, file=sys.stderr)
sys.exit(1 if problems else 0)
