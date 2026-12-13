// Self-contained e2e run: `bun run test:e2e [playwright args]`.
//
// 1. Starts a throwaway Postgres cluster (initdb in a temp dir, free port),
//    unless E2E_DATABASE_URL already names a disposable local database.
// 2. Migrates it and seeds throwaway, verified password accounts: a member,
//    their partner in the same pot, a stranger in another pot, and an
//    outsider whose address is not on the allowlist. The random credentials
//    exist only in this process and the Playwright child.
// 3. Builds the app, then runs Playwright. playwright.config.ts starts the
//    production server against the throwaway database on a free port.
// 4. On a full run, fails if any test failed, was skipped, passed only on
//    retry or went missing (e2e/verify-results.ts).
// 5. Stops the cluster and deletes its directory, even on failure.
//
// No production data, accounts or secrets are used.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hashPassword } from 'better-auth/crypto'
import postgres from 'postgres'
import { RESULTS_FILE, verifyResults } from './verify-results'

// Per-repository settings.
const DATABASE_NAME = 'date_pot_e2e'
const MIGRATE = ['bun', 'server/migrate.ts']
const BUILD = ['bun', 'run', 'build']

const run = (command: string[], env: NodeJS.ProcessEnv = process.env) => {
  const result = spawnSync(command[0], command.slice(1), {
    stdio: 'inherit',
    env
  })
  if (result.status !== 0)
    throw new Error(`${command.join(' ')} exited with ${result.status}`)
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

const cleanup: (() => Promise<void> | void)[] = []
async function teardown() {
  for (const step of cleanup.reverse()) {
    try {
      await step()
    } catch (error) {
      console.error('e2e cleanup:', error)
    }
  }
  cleanup.length = 0
}
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => void teardown().then(() => process.exit(130)))

async function throwawayDatabase() {
  const external = process.env.E2E_DATABASE_URL
  if (external) {
    const url = new URL(external)
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1'].includes(url.hostname)
    )
      throw new Error('E2E_DATABASE_URL must be a local disposable database.')
    if (!/^\/date_pot_e2e(?:_|$)/.test(url.pathname))
      throw new Error('Use a date_pot_e2e disposable database.')
    return external
  }
  if (spawnSync('initdb', ['--version']).status !== 0)
    throw new Error(
      'initdb not found. Install Postgres (brew install postgresql@18) or set E2E_DATABASE_URL to a disposable local database.'
    )
  const dir = await mkdtemp(join(tmpdir(), `${DATABASE_NAME}-`))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const data = join(dir, 'data')
  const port = await freePort()
  // macOS Postgres refuses to start without a valid locale in the
  // environment; TCP only, because temp-dir socket paths can exceed the limit.
  const pgEnv = { ...process.env, LC_ALL: 'C', LANG: 'C' }
  run(
    [
      'initdb',
      '-D',
      data,
      '-U',
      'postgres',
      '--auth=trust',
      '-E',
      'UTF8',
      '--locale=C',
      '--no-instructions'
    ],
    pgEnv
  )
  run(
    [
      'pg_ctl',
      '-D',
      data,
      '-l',
      join(dir, 'postgres.log'),
      '-o',
      `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`,
      '-w',
      'start'
    ],
    pgEnv
  )
  cleanup.push(() =>
    run(['pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop'], pgEnv)
  )
  const admin = postgres(`postgres://postgres@127.0.0.1:${port}/postgres`, {
    max: 1,
    connect_timeout: 2,
    onnotice: () => {}
  })
  await admin.unsafe(`CREATE DATABASE ${DATABASE_NAME}`)
  await admin.end()
  return `postgres://postgres@127.0.0.1:${port}/${DATABASE_NAME}`
}

type Account = { email: string; password: string }

const throwawayAccount = (prefix: string): Account => ({
  email: `${prefix}-${randomUUID()}@example.test`,
  password: randomBytes(24).toString('base64url')
})

// Seeds the fixtures and four verified password accounts:
// - member: Test Kyle, in our pot
// - partner: Test Partner, in the same pot
// - stranger: the only member of another pot
// - outsider: not linked and not on the allowlist, as after access is removed
async function seedAccounts(databaseUrl: string) {
  const accounts = {
    member: throwawayAccount('e2e'),
    partner: throwawayAccount('e2e-partner'),
    stranger: throwawayAccount('e2e-stranger'),
    outsider: throwawayAccount('former-member')
  }
  const links: Partial<Record<keyof typeof accounts, string>> = {
    member: '22222222-2222-4222-8222-222222222221',
    partner: '22222222-2222-4222-8222-222222222222',
    stranger: '99999999-9999-4999-8999-999999999998'
  }
  const sql = postgres(databaseUrl, {
    max: 1,
    connect_timeout: 2,
    onnotice: () => {}
  })
  try {
    await sql.unsafe(
      await Bun.file(
        new URL('../tests/fixtures/seed.sql', import.meta.url)
      ).text()
    )
    for (const [role, account] of Object.entries(accounts)) {
      const id = randomUUID()
      await sql`INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${id}, ${'E2E ' + role}, ${account.email}, true)`
      await sql`INSERT INTO auth_account (id, account_id, provider_id, user_id, password)
        VALUES (${randomUUID()}, ${id}, 'credential', ${id}, ${await hashPassword(account.password)})`
      const member = links[role as keyof typeof accounts]
      if (member)
        await sql`UPDATE "user" SET auth_user_id = ${id} WHERE id = ${member}`
    }
  } finally {
    await sql.end()
  }
  return accounts
}

let exitCode = 1
try {
  const databaseUrl = await throwawayDatabase()
  if (process.env.E2E_DATABASE_URL) {
    // The validated external database is disposable. Recreate both schemas so
    // fixtures and their migration journal describe the same clean state,
    // including after an interrupted or failed browser run.
    const sql = postgres(databaseUrl, {
      max: 1,
      connect_timeout: 2,
      onnotice: () => {}
    })
    try {
      await sql.begin(async (tx) => {
        await tx`DROP SCHEMA IF EXISTS public CASCADE`
        await tx`DROP SCHEMA IF EXISTS drizzle CASCADE`
        await tx`CREATE SCHEMA public`
      })
    } finally {
      await sql.end()
    }
  }
  run(MIGRATE, { ...process.env, DATABASE_URL: databaseUrl })
  const accounts = await seedAccounts(databaseUrl)
  if (process.env.E2E_SKIP_BUILD !== '1') run(BUILD)
  // A previous run's results must never stand in for this one's.
  await rm(RESULTS_FILE, { force: true })

  const port = await freePort()
  const origin = `http://localhost:${port}`
  const child = spawn(
    'bunx',
    ['--no-install', 'playwright', 'test', ...process.argv.slice(2)],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        E2E_PORT: String(port),
        E2E_BASE_URL: origin,
        E2E_DATABASE_URL: databaseUrl,
        E2E_USERNAME: accounts.member.email,
        E2E_PASSWORD: accounts.member.password,
        E2E_PARTNER_USERNAME: accounts.partner.email,
        E2E_PARTNER_PASSWORD: accounts.partner.password,
        E2E_STRANGER_USERNAME: accounts.stranger.email,
        E2E_STRANGER_PASSWORD: accounts.stranger.password,
        E2E_OUTSIDER_USERNAME: accounts.outsider.email,
        E2E_OUTSIDER_PASSWORD: accounts.outsider.password,
        // Production server settings for the throwaway environment. Email is
        // never sent: the seeded accounts sign in with passwords.
        NODE_ENV: 'test',
        PORT: String(port),
        DATABASE_URL: databaseUrl,
        APP_ORIGIN: origin,
        BETTER_AUTH_URL: origin,
        BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
        BREVO_API_KEY: 'e2e-unused',
        AUTH_EMAIL_FROM: 'e2e@example.test',
        AUTH_ALLOWED_EMAILS: [
          accounts.member.email,
          accounts.partner.email,
          accounts.stranger.email
        ].join(',')
      }
    }
  )
  exitCode = await new Promise<number>((resolve) =>
    child.on('exit', (code) => resolve(code ?? 1))
  )
  // Playwright exits 0 when tests are skipped or missing; a full run must not.
  // Arguments (a file, -g, --project) select part of the suite, so the check
  // only applies to a full run.
  if (process.argv.length > 2)
    console.log('Partial run: the full-suite results check was not applied.')
  else {
    const problems = await verifyResults()
    for (const problem of problems) console.error(problem)
    if (problems.length) exitCode = 1
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
} finally {
  await teardown()
}
process.exit(exitCode)
