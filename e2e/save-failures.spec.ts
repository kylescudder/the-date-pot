import { type Page, type TestInfo } from '@playwright/test'
import { expect, test } from './fixtures'

// These journeys cut the network to one tRPC call (the request never reaches
// the server) to show what a member sees when loading or saving fails. The
// retry, and everything else, goes to the real server and database.

const notSaved = 'That wasn’t saved. Check your connection and try again.'

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}

async function addVinyl(page: Page, name: string, artist: string) {
  await page.goto('/vinyls')
  await page.locator('#add-button').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#name').fill(name)
  await dialog.locator('#artist').fill(artist)
  await dialog.getByRole('button', { name: /Add Vinyl/ }).click()
  await page.waitForURL(/\/vinyl\/[0-9a-f-]{36}$/)
}

// Cuts every request to one tRPC procedure until `restore` is called.
async function cut(page: Page, procedure: string) {
  const matches = (url: URL) =>
    url.pathname.startsWith('/api/trpc/') && url.pathname.includes(procedure)
  await page.route(matches, (route) => route.abort('internetdisconnected'))
  return () => page.unroute(matches)
}

test('a change that fails to save says so, keeps the edit and saves on retry', async ({
  page
}, info) => {
  await addVinyl(page, 'Hejira', 'Joni Mitchell')
  const restore = await cut(page, 'vinyl.save')

  await page.locator('#name').fill('Hejira (Remastered)')
  await page.getByRole('button', { name: /Update Vinyl/ }).click()
  await expect(page.getByText(notSaved)).toBeVisible()
  await expect(page.locator('#name')).toHaveValue('Hejira (Remastered)')
  await expect(page.getByText('Hejira (Remastered) updated! 🥳')).toHaveCount(0)
  await capture(page, info, 'save-failed')

  await restore()
  await page.getByRole('button', { name: /Update Vinyl/ }).click()
  await expect(page.getByText('Hejira (Remastered) updated! 🥳')).toBeVisible()
  await page.reload()
  await expect(page.locator('#name')).toHaveValue('Hejira (Remastered)')
})

test('an archive that fails says so and leaves the record in its list', async ({
  page
}, info) => {
  await addVinyl(page, 'Mingus', 'Joni Mitchell')
  const record = page.url()
  const restore = await cut(page, 'vinyl.archive')

  await page.getByRole('button', { name: 'archive' }).click()
  await expect(page.getByText(notSaved)).toBeVisible()
  await expect(page.getByText('Mingus archived 📦')).toHaveCount(0)
  await capture(page, info, 'archive-failed')
  // The page would have left for the list a second after archiving.
  await page.waitForTimeout(1500)
  expect(page.url()).toBe(record)

  await restore()
  await page.goto('/vinyls')
  await expect(page.getByRole('cell', { name: 'Mingus' })).toBeVisible()
})

test('a record without a name is not sent and says what is missing', async ({
  page
}, info) => {
  const saves: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('film.save'))
      saves.push(request.url())
  })
  await page.goto('/films')
  await page.locator('#add-button').click()
  const dialog = page.getByRole('dialog')

  await dialog.getByRole('button', { name: /Add Film/ }).click()
  await expect(dialog.getByText('Name is required')).toBeVisible()
  await dialog.locator('#name').fill('   ')
  await dialog.getByRole('button', { name: /Add Film/ }).click()
  await expect(dialog.getByText('Name is required')).toBeVisible()
  await expect(page).toHaveURL(/\/films$/)
  expect(saves).toEqual([])
  await capture(page, info, 'name-required')

  await dialog.locator('#name').fill('Frances Ha')
  await dialog.getByRole('button', { name: /Add Film/ }).click()
  await page.waitForURL(/\/film\/[0-9a-f-]{36}$/)
  await expect(page.locator('#name')).toHaveValue('Frances Ha')
})

test('a page that fails to load offers Try again, which loads it', async ({
  page
}, info) => {
  // The query retries once by itself, so the page shows its error only after
  // two failed requests; every request fails until the connection returns.
  const restore = await cut(page, 'beer.get')
  await page.goto('/beer/55555555-5555-4555-8555-555555555551')
  await expect(
    page.getByText('Something went wrong getting that beer!')
  ).toBeVisible()
  await capture(page, info, 'load-failed')

  await restore()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('#name')).toHaveValue('Faith')
})
