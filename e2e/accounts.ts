// The throwaway accounts e2e/run.ts seeds, and sign-in through the real form.
import { type Browser, type Page, type TestInfo } from '@playwright/test'
import { clientAddress, expect } from './fixtures'
import postgres from 'postgres'

// member and partner share our pot; stranger is the only member of another.
export type Role = 'member' | 'partner' | 'stranger'

const prefix: Record<Role, string> = {
  member: 'E2E',
  partner: 'E2E_PARTNER',
  stranger: 'E2E_STRANGER'
}

export function credentials(role: Role) {
  const email = process.env[`${prefix[role]}_USERNAME`]
  const password = process.env[`${prefix[role]}_PASSWORD`]
  if (!email || !password)
    throw new Error(`E2E credentials for the ${role} are not set.`)
  return { email, password }
}

// Signs in with the real password form. Traces are off for the suite, and the
// password field is masked in any failure screenshot.
export async function signIn(page: Page, role: Role) {
  const { email, password } = credentials(role)
  await page.goto('/auth/sign-in')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'))
  await expect(page.getByRole('link', { name: 'Beer' })).toBeVisible()
}

// A separate browser session, so signing out or expiring it never touches the
// suite's shared signed-in state.
export async function newSession(browser: Browser, info: TestInfo, role: Role) {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: { cookies: [], origins: [] },
    // Its own client address, like a second device (see fixtures.ts).
    extraHTTPHeaders: {
      'cf-connecting-ip': clientAddress(`${info.testId}:${role}`)
    }
  })
  const page = await context.newPage()
  await signIn(page, role)
  return { context, page }
}

// The throwaway database, for checks the UI cannot show (a request that must
// not have changed anything) and for ending a session.
export async function withDatabase<T>(work: (sql: postgres.Sql) => Promise<T>) {
  const url = process.env.E2E_DATABASE_URL
  if (!url) throw new Error('E2E_DATABASE_URL is not set.')
  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    return await work(sql)
  } finally {
    await sql.end()
  }
}

export async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}
