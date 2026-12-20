import { expect, test } from 'bun:test'
import { selectedValue } from '../src/lib/models/select-options'

test('a single choice is sent as one id, however the picker reports it', () => {
  const id = '44444444-4444-4444-8444-4444444444b2'
  // A fresh pick from MultiSelector in single mode.
  expect(selectedValue([id])).toBe(id)
  // A saved record's value, as loaded into the form.
  expect(selectedValue(id)).toBe(id)
  // Nothing picked, or the pick removed.
  expect(selectedValue([])).toBe('')
  expect(selectedValue('')).toBe('')
  expect(selectedValue(null)).toBe('')
  expect(selectedValue(undefined)).toBe('')
})
