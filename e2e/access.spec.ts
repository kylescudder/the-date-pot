import { request } from '@playwright/test'
import { clientAddress, expect, test } from './fixtures'
import { capture, credentials, newSession, withDatabase } from './accounts'

const faith = '55555555-5555-4555-8555-555555555551'
const blue = '/vinyl/55555555-5555-4555-8555-5555555555a1'

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('a signed-out visitor to a pot is sent to sign in, then returned to it', async ({
    page
  }, info) => {
    await page.goto('/films')
    await page.waitForURL(/\/auth\/sign-in\?redirectTo=%2Ffilms/)
    await expect(page.getByRole('cell', { name: 'Lady Bird' })).toHaveCount(0)

    const { email, password } = credentials('member')
    await page.locator('#email').fill(email)
    await page.locator('#password').fill(password)
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/films')
    await expect(page.getByRole('cell', { name: 'Lady Bird' })).toBeVisible()
    await capture(page, info, 'returned-to-films')
  })
})

test('signed-out and cross-site requests cannot read or change a pot', async ({
  baseURL
}, info) => {
  // No cookies at all: Playwright would otherwise apply the suite's
  // signed-in state to this context too.
  const api = await request.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { 'cf-connecting-ip': clientAddress(info.testId) }
  })
  try {
    expect((await api.get('/api/trpc/users.me')).status()).toBe(401)
    expect((await api.get('/api/trpc/beer.list')).status()).toBe(401)
    const hijack = {
      data: {
        json: {
          id: faith,
          name: 'Hijacked',
          abv: 1,
          archive: false,
          breweries: [],
          beerTypes: []
        }
      }
    }
    expect((await api.post('/api/trpc/beer.save', hijack)).status()).toBe(401)
    expect(
      (
        await api.post(`/api/trpc/beer.archive`, {
          data: { json: faith }
        })
      ).status()
    ).toBe(401)
    // Another site's page cannot use a member's cookies to call the API.
    expect(
      (
        await api.post('/api/trpc/beer.save', {
          ...hijack,
          headers: { Origin: 'https://attacker.example' }
        })
      ).status()
    ).toBe(403)
    // Only the auth endpoints the app uses are exposed.
    expect((await api.get('/api/auth/list-sessions')).status()).toBe(404)
    expect((await api.get('/api/auth/admin/list-users')).status()).toBe(404)
  } finally {
    await api.dispose()
  }
  const [row] = await withDatabase(
    (sql) => sql`SELECT name, archive FROM beer WHERE id = ${faith}`
  )
  expect(row).toEqual({ name: 'Faith', archive: false })
})

test('a member stays signed in across reloads and tabs, and signing out ends it', async ({
  browser
}, info) => {
  const { context, page } = await newSession(browser, info, 'partner')
  try {
    await page.reload()
    await expect(page.getByRole('link', { name: 'Beer' })).toBeVisible()
    const tab = await context.newPage()
    await tab.goto('/films')
    await expect(tab.getByRole('cell', { name: 'Lady Bird' })).toBeVisible()
    await tab.close()

    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('menuitem', { name: 'Sign Out' }).click()
    await page.waitForURL(/\/auth\/sign-in/)
    await capture(page, info, 'signed-out')

    await page.goBack()
    await page.waitForURL(/\/auth\/sign-in/)
    await expect(page.getByRole('link', { name: 'Beer' })).toHaveCount(0)
    expect((await page.request.get('/api/trpc/users.me')).status()).toBe(401)
  } finally {
    await context.close()
  }
})

test('an expired session cannot save, says so, and is sent back to sign in', async ({
  browser
}, info) => {
  const { context, page } = await newSession(browser, info, 'partner')
  try {
    await page.goto(blue)
    await expect(page.locator('#artist')).toHaveValue('Joni Mitchell')
    const { email } = credentials('partner')
    await withDatabase(
      (
        sql
      ) => sql`UPDATE auth_session SET expires_at = now() - interval '1 minute'
        WHERE user_id = (SELECT id FROM auth_user WHERE email = ${email})`
    )

    await page.locator('#name').fill('Blue (expired session)')
    await page.getByRole('button', { name: /Update Vinyl/ }).click()
    await expect(
      page.getByText('Your session has ended. Sign in again to save changes.')
    ).toBeVisible()
    await capture(page, info, 'session-ended')
    await page.reload()
    await page.waitForURL(/\/auth\/sign-in/)
    const [row] = await withDatabase(
      (sql) =>
        sql`SELECT name FROM vinyl WHERE id = '55555555-5555-4555-8555-5555555555a1'`
    )
    expect(row).toEqual({ name: 'Blue' })
  } finally {
    await context.close()
  }
})
