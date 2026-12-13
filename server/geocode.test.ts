import { afterEach, expect, test } from 'bun:test'
import { createGeocoder } from '../src/server/geocode'

// Google's Geocoding API is the only outside service here, so only `fetch` is
// replaced; the geocoder's own handling of each answer is what runs.
const realFetch = globalThis.fetch
const requests: URL[] = []

function answer(respond: () => Response | Promise<Response>) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    requests.push(new URL(input instanceof Request ? input.url : input))
    return respond()
  }) as typeof fetch
}

afterEach(() => {
  globalThis.fetch = realFetch
  requests.length = 0
})

test('an address Google can place comes back as [lng, lat]', async () => {
  answer(() =>
    Response.json({
      results: [{ geometry: { location: { lat: 53.48, lng: -2.24 } } }]
    })
  )
  expect(await createGeocoder('key')('Rudy’s, Ancoats')).toEqual([-2.24, 53.48])
  expect(requests).toHaveLength(1)
  expect(requests[0].origin + requests[0].pathname).toBe(
    'https://maps.googleapis.com/maps/api/geocode/json'
  )
  expect(requests[0].searchParams.get('address')).toBe('Rudy’s, Ancoats')
  expect(requests[0].searchParams.get('key')).toBe('key')
})

test('no key, no match, an error status, bad JSON or no answer all mean no map', async () => {
  answer(() => Response.json({ results: [] }))
  expect(await createGeocoder(undefined)('Manchester')).toEqual([])
  expect(await createGeocoder('')('Manchester')).toEqual([])
  expect(requests).toHaveLength(0)

  expect(await createGeocoder('key')('Nowhere')).toEqual([])
  answer(() => Response.json({ status: 'REQUEST_DENIED' }, { status: 403 }))
  expect(await createGeocoder('key')('Manchester')).toEqual([])
  answer(() => new Response('<html>', { status: 200 }))
  expect(await createGeocoder('key')('Manchester')).toEqual([])
  answer(() => Promise.reject(new TypeError('fetch failed')))
  expect(await createGeocoder('key')('Manchester')).toEqual([])
})
