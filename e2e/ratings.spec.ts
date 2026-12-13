import { type Locator } from '@playwright/test'
import { expect, test } from './fixtures'
import { capture } from './accounts'

const grindsmith = '/coffee/55555555-5555-4555-8555-555555555561'

// Each star is 40px wide: the right edge gives a whole star, the left quarter
// a half star.
async function rate(stars: Locator, value: number) {
  const index = Math.ceil(value) - 1
  const star = stars.locator(':scope > div').nth(index)
  const box = (await star.boundingBox())!
  await star.click({
    position: {
      x: Number.isInteger(value) ? box.width - 2 : box.width / 4,
      y: box.height / 2
    }
  })
}

test('a partner’s coffee rating is added, changes the averages and can be removed', async ({
  page
}, info) => {
  await page.goto(grindsmith)
  await expect(page.locator('#name')).toHaveValue('Grindsmith')

  await page.getByRole('button', { name: 'add', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Rating' })
  await dialog.getByPlaceholder('Pick one').click()
  await dialog.getByRole('option', { name: 'Test Partner' }).click()
  // The picker stays open after a pick and covers the stars.
  await dialog.getByRole('heading', { name: 'Add Rating' }).click()
  await expect(dialog.getByRole('option')).toHaveCount(0)
  const stars = dialog.getByRole('group', { name: /^Rating: / })
  await rate(stars.nth(0), 4)
  await rate(stars.nth(1), 2.5)
  await expect(stars.nth(0)).toHaveAccessibleName('Rating: 4.00 out of 5 stars')
  await expect(stars.nth(1)).toHaveAccessibleName('Rating: 2.50 out of 5 stars')
  await dialog.getByRole('button', { name: 'Add Rating' }).click()
  await expect(dialog).toBeHidden()

  await page.reload()
  const partner = page.getByRole('button', {
    name: "Remove Test Partner's rating"
  })
  await expect(partner).toBeVisible()
  await capture(page, info, 'partner-rating-saved')

  // Test Kyle: taste 5, experience 4. Test Partner: taste 4, experience 2.5.
  // Averages: taste 4.5, experience 3.25, overall (4.5 + 3.25) / 2 = 3.875,
  // shown to the nearest half star.
  await page.goto('/coffees')
  const row = page.getByRole('row').filter({
    has: page.getByRole('cell', { name: 'Grindsmith', exact: true })
  })
  for (const name of [
    'Rating: 4.00 out of 5 stars',
    'Rating: 4.50 out of 5 stars',
    'Rating: 3.25 out of 5 stars'
  ])
    await expect(row.getByRole('group', { name })).toBeVisible()
  await capture(page, info, 'coffee-averages')

  await page.goto(grindsmith)
  await partner.click()
  await expect(page.getByText("Test Partner's rating deleted 🗑️")).toBeVisible()
  await page.reload()
  await expect(page.getByText('Test Kyle')).toBeVisible()
  await expect(page.getByText('Test Partner')).toHaveCount(0)
})
