import { type Page, type TestInfo } from '@playwright/test'
import { expect, test } from './fixtures'

const rudys = '/restaurant/55555555-5555-4555-8555-555555555581'

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path, fullPage: true })
  await info.attach(name, { path, contentType: 'image/png' })
}

async function addNote(page: Page, note: string) {
  await page.getByRole('button', { name: 'add', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Note' })
  await dialog.getByLabel('Note').fill(note)
  await dialog.getByRole('button', { name: 'Update Note' }).click()
  await expect(dialog).toBeHidden()
}

test('a restaurant’s notes are kept after a reload, and a removed note stays gone', async ({
  page
}, info) => {
  await page.goto(rudys)
  await expect(page.locator('#name')).toHaveValue("Rudy's Pizza")

  await addNote(page, 'Book a table on Fridays')
  await addNote(page, 'Try the Napoli')
  await page.reload()
  await expect(page.getByText('Book a table on Fridays')).toBeVisible()
  await expect(page.getByText('Try the Napoli')).toBeVisible()
  await capture(page, info, 'notes-saved')

  await page.getByRole('button', { name: 'Remove note' }).first().click()
  await expect(page.getByText('Note deleted 🗑️')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Try the Napoli')).toBeVisible()
  await expect(page.getByText('Book a table on Fridays')).toHaveCount(0)
  await capture(page, info, 'note-removed')
})

test('a blank note cannot be added', async ({ page }) => {
  await page.goto(rudys)
  await page.getByRole('button', { name: 'add', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add Note' })
  await dialog.getByLabel('Note').fill('   ')
  await expect(
    dialog.getByRole('button', { name: 'Update Note' })
  ).toBeDisabled()
})

test('adding a note keeps unsaved edits to the rest of the form', async ({
  page
}, info) => {
  await page.goto(rudys)
  await expect(page.locator('#name')).toHaveValue("Rudy's Pizza")
  await page.locator('#name').fill("Rudy's Pizza Ancoats")

  await addNote(page, 'Cash only on weekends')
  await expect(page.getByText('Cash only on weekends')).toBeVisible()
  await expect(page.locator('#name')).toHaveValue("Rudy's Pizza Ancoats")
  await capture(page, info, 'edit-kept-after-note')

  // The note was saved on its own; the unsaved name was not.
  await page.reload()
  await expect(page.getByText('Cash only on weekends')).toBeVisible()
  await expect(page.locator('#name')).toHaveValue("Rudy's Pizza")
})
