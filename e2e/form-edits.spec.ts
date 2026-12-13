import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { capture, withDatabase } from './accounts'

const group = '11111111-1111-4111-8111-111111111111'
const member = '22222222-2222-4222-8222-222222222221'

// Lets a finished fetch reach the screen: the query cache notifies on a
// timer, then React commits on the next frames.
async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        setTimeout(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
      )
  )
}

test('unsaved edits stay when someone comes back to the tab', async ({
  page
}, info) => {
  await page.goto('/film/55555555-5555-4555-8555-555555555571')
  await expect(page.locator('#name')).toHaveValue('Lady Bird')
  await page.locator('#name').fill('Lady Bird (draft)')

  // Returning to the tab fetches the film again.
  const refetched = page.waitForResponse((response) =>
    response.url().includes('film.get')
  )
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await (await refetched).finished()
  await settle(page)
  await expect(page.locator('#name')).toHaveValue('Lady Bird (draft)')
  await capture(page, info, 'draft-kept-after-refetch')
})

test('unsaved edits stay while ratings are added and removed, then save', async ({
  page
}, info) => {
  const coffee = '55555555-5555-4555-8555-555555555563'
  await withDatabase(
    (sql) => sql`
      WITH added AS (
        INSERT INTO coffee (id, name, archive, "userGroupId", "addedById", address)
        VALUES (${coffee}, 'Edit Roasters', false, ${group}, ${member}, '')
        RETURNING id
      )
      INSERT INTO "coffeeRating" (id, "userId", "coffeeId", experience, taste)
      SELECT gen_random_uuid(), ${member}, id, 3, 3 FROM added`
  )
  await page.goto(`/coffee/${coffee}`)
  await expect(page.locator('#name')).toHaveValue('Edit Roasters')
  await page.locator('#name').fill('Edit Roasters Ancoats')

  await page.getByRole('button', { name: 'add', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Rating' })
  await dialog.getByPlaceholder('Pick one').click()
  await dialog.getByRole('option', { name: 'Test Partner' }).click()
  await dialog.getByRole('heading', { name: 'Add Rating' }).click()
  await dialog.getByRole('button', { name: 'Add Rating' }).click()
  await expect(dialog).toBeHidden()
  const partner = page.getByRole('button', {
    name: "Remove Test Partner's rating"
  })
  await expect(partner).toBeVisible()
  await settle(page)
  await expect(page.locator('#name')).toHaveValue('Edit Roasters Ancoats')

  await page.getByRole('button', { name: "Remove Test Kyle's rating" }).click()
  await expect(page.getByText("Test Kyle's rating deleted 🗑️")).toBeVisible()
  await settle(page)
  await expect(page.locator('#name')).toHaveValue('Edit Roasters Ancoats')
  await capture(page, info, 'draft-kept-after-ratings')

  await page.getByRole('button', { name: 'Update Coffee' }).click()
  await expect(
    page.getByText('Edit Roasters Ancoats updated! 🥳')
  ).toBeVisible()
  await page.reload()
  await expect(page.locator('#name')).toHaveValue('Edit Roasters Ancoats')
  await expect(partner).toBeVisible()
  await expect(
    page.getByRole('button', { name: "Remove Test Kyle's rating" })
  ).toHaveCount(0)
})

test('a record opened from an out-of-date cache shows what was saved since', async ({
  page
}) => {
  const vinyl = '55555555-5555-4555-8555-5555555555a2'
  await withDatabase(
    (sql) => sql`
      INSERT INTO vinyl (id, name, artist, archive, purchased, "userGroupId", "addedById")
      VALUES (${vinyl}, 'The Hissing of Summer Lawns', 'Joni Mitchell', false, false, ${group}, ${member})`
  )
  // Every step stays inside the app (the sidebar's links load a new page),
  // so the vinyl's first copy is still in the cache when it is opened again.
  await page.goto('/vinyls')
  await page
    .getByRole('cell', { name: 'The Hissing of Summer Lawns', exact: true })
    .click()
  await page.waitForURL((url) => url.pathname === `/vinyl/${vinyl}`)
  await expect(page.locator('#name')).toHaveValue('The Hissing of Summer Lawns')

  // A partner renames it meanwhile.
  await withDatabase(
    (sql) =>
      sql`UPDATE vinyl SET name = 'The Hissing of Summer Lawns (remaster)' WHERE id = ${vinyl}`
  )
  await page.goBack()
  await page.waitForURL((url) => url.pathname === '/vinyls')
  await page
    .getByRole('cell', {
      name: 'The Hissing of Summer Lawns (remaster)',
      exact: true
    })
    .click()
  await page.waitForURL((url) => url.pathname === `/vinyl/${vinyl}`)
  await expect(page.locator('#name')).toHaveValue(
    'The Hissing of Summer Lawns (remaster)'
  )
})
