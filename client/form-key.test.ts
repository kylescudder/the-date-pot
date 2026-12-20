import { expect, test } from 'bun:test'
import { formKey } from '../src/lib/form-key'

const fetched = { isFetchedAfterMount: true }
const cached = { isFetchedAfterMount: false }

test('a form is redrawn once its data is fetched, then never again', () => {
  const opened = formKey('a', [cached, fetched])
  const fresh = formKey('a', [fetched, fetched])
  expect(fresh).not.toBe(opened)
  // Later fetches change nothing the key is made from.
  expect(formKey('a', [fetched, fetched])).toBe(fresh)
  expect(formKey('b', [fetched, fetched])).not.toBe(fresh)
})
