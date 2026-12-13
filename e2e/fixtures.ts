// Every spec imports `test` and `expect` from here, not from
// @playwright/test (ESLint enforces it).
//
// Better Auth rate-limits by client address (src/server/auth-factory.ts:
// 5 password sign-ins and 60 requests a minute per path). In production
// Cloudflare sends each visitor's address as cf-connecting-ip. Locally there is
// no such header, so the whole suite would share one bucket and later tests
// would be refused as if one person had made every request. Each test, and
// each extra session it opens, presents its own address the way Cloudflare
// does. The limits themselves are unchanged.
import { test as base } from '@playwright/test'

export { expect } from '@playwright/test'

// An address in 198.18.0.0/15, the range reserved for network testing.
export function clientAddress(seed: string) {
  let hash = 2166136261
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  hash >>>= 0
  return `198.${18 + ((hash >>> 16) & 1)}.${(hash >>> 8) & 255}.${hash & 255}`
}

export const test = base.extend({
  extraHTTPHeaders: async ({ extraHTTPHeaders }, provide, info) => {
    await provide({
      ...extraHTTPHeaders,
      'cf-connecting-ip': clientAddress(info.testId)
    })
  }
})
