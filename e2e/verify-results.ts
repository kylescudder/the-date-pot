// Checks a full Playwright run's JSON results, so a run that exits 0 with
// tests missing, skipped or retried into passing still fails.
//
// `bun run test:e2e` calls this after every full run; run it by hand with
// `bun e2e/verify-results.ts [results.json]`.
import { readFile } from 'node:fs/promises'

// The number of tests in the suite. Raise it when adding tests: it catches a
// spec that silently stops collecting tests.
export const MINIMUM_TESTS = 13
export const RESULTS_FILE = 'state/e2e/results.json'

type Results = {
  stats?: {
    expected?: number
    unexpected?: number
    skipped?: number
    flaky?: number
  }
  errors?: unknown[]
}

// Returns the reasons the run must fail; an empty list means it passed.
export async function verifyResults(file = RESULTS_FILE) {
  let results: Results
  try {
    results = JSON.parse(await readFile(file, 'utf8')) as Results
  } catch {
    return [`No Playwright results at ${file}.`]
  }
  const {
    expected = 0,
    unexpected = 0,
    skipped = 0,
    flaky = 0
  } = results.stats ?? {}
  const total = expected + unexpected + skipped + flaky
  console.log(
    `E2E results: ${expected} passed, ${unexpected} failed, ${skipped} skipped, ${flaky} flaky (${total} tests, minimum ${MINIMUM_TESTS}).`
  )
  const problems: string[] = []
  if (unexpected) problems.push(`${unexpected} test(s) failed.`)
  if (skipped) problems.push(`${skipped} test(s) were skipped.`)
  if (flaky) problems.push(`${flaky} test(s) passed only on retry.`)
  if (results.errors?.length)
    problems.push(`${results.errors.length} error(s) outside tests.`)
  if (total < MINIMUM_TESTS)
    problems.push(
      `Only ${total} test(s) ran; the suite has at least ${MINIMUM_TESTS}.`
    )
  return problems
}

if (import.meta.main) {
  const problems = await verifyResults(process.argv[2])
  for (const problem of problems) console.error(problem)
  process.exit(problems.length ? 1 : 0)
}
