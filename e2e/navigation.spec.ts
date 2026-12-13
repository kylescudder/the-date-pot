import { expect, test } from './fixtures'
import { capture } from './accounts'

test('the film list searches names and directors, and says when nothing matches', async ({
  page
}, info) => {
  await page.goto('/films')
  await expect(page.getByRole('cell', { name: 'Lady Bird' })).toBeVisible()
  await page.locator('#search-button').click()
  const search = page.getByPlaceholder('Search...')
  await expect(search).toBeFocused()

  await page.keyboard.type('GERWIG')
  await expect(page.getByRole('cell', { name: 'Lady Bird' })).toBeVisible()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await capture(page, info, 'search-director')

  await search.fill('no such film')
  await expect(page.getByText('No results.')).toBeVisible()
  await capture(page, info, 'search-empty')

  await search.fill('')
  await expect(page.getByRole('cell', { name: 'Lady Bird' })).toBeVisible()
})

test('Escape closes the add dialog without adding anything', async ({
  page
}) => {
  await page.goto('/vinyls')
  await page.locator('#add-button').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#name').fill('Never Added')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.reload()
  await expect(page.getByRole('cell', { name: 'Blue' })).toBeVisible()
  await expect(page.getByText('Never Added')).toHaveCount(0)
})

test.describe('on a phone-width screen', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the menu button opens the pots and goes to another one', async ({
    page
  }, info) => {
    await page.goto('/beers')
    await expect(page.getByRole('cell', { name: 'Faith' })).toBeVisible()
    await page.getByRole('button', { name: 'Toggle Sidebar' }).click()
    const film = page.getByRole('link', { name: 'Film' })
    await expect(film).toBeVisible()
    await capture(page, info, 'phone-sidebar')
    await film.click()
    await page.waitForURL(/\/films$/)
    await expect(page.getByRole('cell', { name: 'Lady Bird' })).toBeVisible()
    await expect(film).toBeHidden()
  })
})
