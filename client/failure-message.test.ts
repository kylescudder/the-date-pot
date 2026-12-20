import { expect, test } from 'bun:test'
import { TRPCClientError } from '@trpc/client'
import { requiredText } from '../src/lib/form-rules'
import { failureMessage } from '../src/lib/toast'

const refused = (code: string) =>
  new TRPCClientError('refused', {
    result: { error: { code: -32600, message: 'refused', data: { code } } }
  })

test('a change that was not saved says why, without server details', () => {
  expect(failureMessage(refused('BAD_REQUEST'))).toBe(
    'That wasn’t saved: check the details and try again.'
  )
  expect(failureMessage(refused('UNAUTHORIZED'))).toBe(
    'Your session has ended. Sign in again to save changes.'
  )
  expect(failureMessage(refused('NOT_FOUND'))).toBe(
    'That wasn’t saved: it no longer exists in your pot.'
  )
  for (const error of [
    refused('INTERNAL_SERVER_ERROR'),
    new TRPCClientError('Failed to fetch'),
    new Error('offline'),
    undefined
  ])
    expect(failureMessage(error)).toBe(
      'That wasn’t saved. Check your connection and try again.'
    )
})

test('names must have text and fit what the server accepts', () => {
  const { validate, maxLength } = requiredText('Name')
  expect(validate('')).toBe('Name is required')
  expect(validate('   ')).toBe('Name is required')
  expect(validate(undefined)).toBe('Name is required')
  expect(validate('Faith')).toBe(true)
  expect(maxLength.value).toBe(300)
})
