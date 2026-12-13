// Checks the JUnit reports `bun run test` writes, so a run that exits 0 with
// tests missing, skipped or left as placeholders still fails.
import { readFile } from 'node:fs/promises'

// The number of tests in each suite. Raise these when adding tests: they catch
// a test file that silently stops collecting tests.
const MINIMUM_TESTS: Record<string, number> = {
  'state/test/server.xml': 44,
  'state/test/client.xml': 10
}

const attribute = (tag: string, name: string) =>
  Number(new RegExp(`\\s${name}="(\\d+)"`).exec(tag)?.[1] ?? 0)

export async function verifyReport(file: string, minimum: number) {
  let xml: string
  try {
    xml = await readFile(file, 'utf8')
  } catch {
    return [`No test report at ${file}.`]
  }
  const root = /<testsuites\b[^>]*>/.exec(xml)?.[0]
  if (!root) return [`${file} is not a JUnit report.`]
  const tests = attribute(root, 'tests')
  const failures = attribute(root, 'failures') + attribute(root, 'errors')
  const skipped = attribute(root, 'skipped') + attribute(root, 'todo')
  console.log(
    `${file}: ${tests} tests, ${failures} failed, ${skipped} skipped (minimum ${minimum}).`
  )
  const problems: string[] = []
  if (failures) problems.push(`${file}: ${failures} test(s) failed.`)
  if (skipped) problems.push(`${file}: ${skipped} test(s) were skipped.`)
  if (tests < minimum)
    problems.push(
      `${file}: only ${tests} test(s) ran; the suite has at least ${minimum}.`
    )
  // A test file whose tests vanished still appears, with no tests in it.
  for (const [, name] of xml.matchAll(
    /<testsuite\b[^>]*\sname="([^"]*)"[^>]*\stests="0"/g
  ))
    problems.push(`${file}: ${name} ran no tests.`)
  return problems
}

if (import.meta.main) {
  const problems = (
    await Promise.all(
      Object.entries(MINIMUM_TESTS).map(([file, minimum]) =>
        verifyReport(file, minimum)
      )
    )
  ).flat()
  for (const problem of problems) console.error(problem)
  process.exit(problems.length ? 1 : 0)
}
