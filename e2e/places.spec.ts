import { type Locator } from '@playwright/test'
import { expect, test } from './fixtures'
import { capture } from './accounts'

// Opens a MultiSelector from its input and chooses an option.
async function pick(input: Locator, option: string) {
  await input.click()
  await input.page().getByRole('option', { name: option }).click()
}

test('a restaurant is added with a cuisine, renamed, and archived', async ({
  page
}, info) => {
  await page.goto('/restaurants')
  await page.locator('#add-button').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#name').fill('Mowgli')
  // Cuisines comes first, then When; both say 'Pick some'.
  await pick(dialog.getByPlaceholder('Pick some').first(), 'Thai')
  await dialog.getByRole('button', { name: /Add Restaurant/ }).click()
  await page.waitForURL(/\/restaurant\/[0-9a-f-]{36}$/)

  await page.reload()
  await expect(page.locator('#name')).toHaveValue('Mowgli')
  await expect(
    page.getByRole('button', { name: 'Remove Thai option' })
  ).toBeVisible()
  await page.locator('#name').fill('Mowgli Street Food')
  await page.getByRole('button', { name: /Update Restaurant/ }).click()
  await expect(page.getByText('Mowgli Street Food updated! 🥳')).toBeVisible()
  await page.reload()
  await expect(page.locator('#name')).toHaveValue('Mowgli Street Food')
  await capture(page, info, 'restaurant-renamed')

  await page.getByRole('button', { name: 'archive' }).click()
  await expect(page.getByText('Mowgli Street Food archived 📦')).toBeVisible()
  await page.waitForURL(/\/restaurants$/)
  await expect(page.getByRole('cell', { name: "Rudy's Pizza" })).toBeVisible()
  await expect(page.getByText('Mowgli Street Food')).toHaveCount(0)
})

test('an activity is added with a cost, the cost changed, and archived', async ({
  page
}, info) => {
  await page.goto('/activities')
  await page.locator('#add-button').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#name').fill('Climbing')
  await pick(dialog.getByPlaceholder('How spenny...?'), '££')
  await dialog.getByRole('button', { name: /Add Activity/ }).click()
  await page.waitForURL(/\/activity\/[0-9a-f-]{36}$/)

  await page.reload()
  await expect(page.locator('#name')).toHaveValue('Climbing')
  await page.getByRole('button', { name: 'Remove ££ option' }).click()
  await pick(page.getByPlaceholder('How spenny...?'), 'Free')
  await page.getByRole('button', { name: /Update Activity/ }).click()
  await expect(page.getByText('Climbing updated! 🥳')).toBeVisible()
  await page.reload()
  await expect(
    page.getByRole('button', { name: 'Remove Free option' })
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Remove ££ option' })
  ).toHaveCount(0)
  await capture(page, info, 'activity-cost-changed')

  await page.getByRole('button', { name: 'archive' }).click()
  await expect(page.getByText('Climbing archived 📦')).toBeVisible()
  await page.waitForURL(/\/activities$/)
  await expect(page.getByRole('cell', { name: 'Crazy golf' })).toBeVisible()
  await expect(page.getByText('Climbing')).toHaveCount(0)
})
