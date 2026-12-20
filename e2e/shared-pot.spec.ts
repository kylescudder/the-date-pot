import { expect, test } from './fixtures'
import { capture, newSession } from './accounts'

// The suite's shared page is the member (Test Kyle). The partner shares the
// pot; the stranger has a pot of their own.

test('a film one member adds is in their partner’s pot and not in a stranger’s', async ({
  page,
  browser
}, info) => {
  await page.goto('/films')
  await page.locator('#add-button').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#name').fill('Past Lives')
  await dialog.getByRole('button', { name: /Add Film/ }).click()
  await page.waitForURL(/\/film\/[0-9a-f-]{36}$/)
  const film = new URL(page.url()).pathname

  const partner = await newSession(browser, info, 'partner')
  try {
    await partner.page.goto('/films')
    await partner.page.getByRole('cell', { name: 'Past Lives' }).click()
    await partner.page.waitForURL(film)
    await expect(partner.page.locator('#name')).toHaveValue('Past Lives')
    await capture(partner.page, info, 'partner-sees-film')
  } finally {
    await partner.context.close()
  }

  const stranger = await newSession(browser, info, 'stranger')
  try {
    await stranger.page.goto('/films')
    await expect(stranger.page.getByText('No results.')).toBeVisible()
    await expect(stranger.page.getByText('Past Lives')).toHaveCount(0)
    await stranger.page.goto(film)
    await expect(
      stranger.page.getByText('Something went wrong getting that film!')
    ).toBeVisible()
    await expect(stranger.page.locator('#name')).toHaveCount(0)
    await capture(stranger.page, info, 'stranger-refused-film')
  } finally {
    await stranger.context.close()
  }
})

test('a stranger sees their own pot, not ours', async ({ browser }, info) => {
  const stranger = await newSession(browser, info, 'stranger')
  try {
    await stranger.page.goto('/beers')
    await expect(
      stranger.page.getByRole('cell', { name: "Someone Else's Beer" })
    ).toBeVisible()
    await expect(stranger.page.getByText('Faith')).toHaveCount(0)
    await stranger.page.goto('/beer/55555555-5555-4555-8555-555555555551')
    await expect(
      stranger.page.getByText('Something went wrong getting that beer!')
    ).toBeVisible()
  } finally {
    await stranger.context.close()
  }
})
