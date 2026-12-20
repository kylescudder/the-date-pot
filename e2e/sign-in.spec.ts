import { type TestInfo } from '@playwright/test'
import { expect, test } from './fixtures'

// Signed-out visitors start with no session, so these tests do not reuse the
// shared storage state: revoking a session here would break other journeys.
test.use({ storageState: { cookies: [], origins: [] } })

// Saves a PNG of the settled page and attaches it to this test's report entry.
async function capture(
  page: import('@playwright/test').Page,
  info: TestInfo,
  name: string
) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}

test('a signed-out member signs in with email and password and reaches their pots and profile', async ({
  page
}, info) => {
  const email = process.env.E2E_USERNAME
  const password = process.env.E2E_PASSWORD
  if (!email || !password) throw new Error('E2E credentials are not set.')

  await page.goto('/auth/sign-in')
  await expect(page.locator('#email')).toBeVisible()
  await capture(page, info, 'sign-in-page')

  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/'), {
    timeout: 30000
  })
  await expect(page.getByRole('link', { name: 'Beer' })).toBeVisible()
  await capture(page, info, 'signed-in-pots')

  await page.goto('/profile')
  await expect(
    page.getByRole('heading', { name: 'Your profile' })
  ).toBeVisible()
  await capture(page, info, 'profile')
})

test('a wrong password is rejected and the member stays signed out', async ({
  page
}, info) => {
  const email = process.env.E2E_USERNAME
  if (!email) throw new Error('E2E credentials are not set.')

  await page.goto('/auth/sign-in')
  await expect(page.locator('#email')).toBeVisible()

  await page.locator('#email').fill(email)
  await page.locator('#password').fill('not-the-password-' + Date.now())
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()

  await expect(page.getByRole('alert').first()).toBeVisible()
  await expect(page).toHaveURL(/\/auth\/sign-in/)
  await capture(page, info, 'sign-in-rejected')
})

test('an address that is no longer allowed cannot sign in, even with the right password', async ({
  page,
  context
}, info) => {
  const email = process.env.E2E_OUTSIDER_USERNAME
  const password = process.env.E2E_OUTSIDER_PASSWORD
  if (!email || !password) throw new Error('E2E credentials are not set.')

  await page.goto('/auth/sign-in?redirectTo=%2Fbeers')
  await expect(page.locator('#email')).toBeVisible()
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()

  await expect(
    page.getByText('This account does not have access.')
  ).toBeVisible()
  await expect(page).toHaveURL(/\/auth\/sign-in/)
  expect(
    (await context.cookies()).some((c) => c.name.includes('session_token'))
  ).toBe(false)
  await capture(page, info, 'former-member-refused')

  // The protected route still sends them back to sign-in.
  await page.goto('/beers')
  await page.waitForURL(/\/auth\/sign-in/)
  await expect(page.getByRole('link', { name: 'Beer' })).toHaveCount(0)
  expect((await page.request.get('/api/trpc/users.me')).status()).toBe(401)
})
