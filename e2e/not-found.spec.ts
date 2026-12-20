import { type Page, type TestInfo } from '@playwright/test'
import { expect, test } from './fixtures'

// Saves a PNG of the settled page and attaches it to this test's report entry.
async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}

test('a signed-in member at an unknown page gets a 404 and a way back to the pot', async ({
  page
}, info) => {
  const response = await page.goto('/no-such-page')
  expect(response?.status()).toBe(404)
  const heading = page.getByRole('heading', {
    name: 'This page could not be found.'
  })
  await expect(heading).toBeVisible()
  await capture(page, info, 'not-found')

  // The home page has no heading of its own; the pots in the sidebar show it.
  await page.getByRole('link', { name: 'Back to the pot' }).click()
  await expect(page).toHaveURL('/')
  await expect(heading).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Beer' })).toBeVisible()
})

test('a signed-out visitor at an unknown page is sent to sign in', async ({
  browser,
  baseURL
}) => {
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] }
  })
  try {
    const page = await context.newPage()
    await page.goto('/no-such-page')
    await page.waitForURL(/\/auth\/sign-in/)
    await expect(page.locator('#email')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Beer' })).toHaveCount(0)
  } finally {
    await context.close()
  }
})
