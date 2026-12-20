import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate as migrateDrizzle } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import { database, migrate, orm, type Database } from '../src/server/db'
import { appRouter } from '../src/server/router'
import { createApp } from './app'
import { createHealthCheck } from '../src/server/health'

if (!process.env.TEST_DATABASE_URL)
  throw new Error(
    'TEST_DATABASE_URL must identify a disposable test PostgreSQL service'
  )
const admin = postgres(process.env.TEST_DATABASE_URL, {
  max: 1,
  connect_timeout: 2,
  onnotice: () => {}
})
const name = 'datepot_ci_' + randomUUID().replaceAll('-', '').slice(0, 10)
const pushedName = name + '_pushed'
const previousName = name + '_previous'
const clients: Database[] = []
let sql: Database

function databaseUrl(db: string) {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  url.pathname = '/' + db
  return url.toString()
}
function client(db: string) {
  const connection = database(databaseUrl(db))
  clients.push(connection)
  return connection
}

const kyle = '22222222-2222-4222-8222-222222222221'
const partnerId = '22222222-2222-4222-8222-222222222222'
const strangerBeer = '99999999-9999-4999-8999-999999999991'
const faith = '55555555-5555-4555-8555-555555555551'
const northernMonk = '44444444-4444-4444-8444-444444444441'
const cloudwater = '44444444-4444-4444-8444-444444444442'
const ipa = '44444444-4444-4444-8444-444444444451'

const caller = (userId: string | null) =>
  appRouter.createCaller({
    db: orm(sql),
    userId,
    geocode: async (address) => (address === 'Manchester' ? [-2.24, 53.48] : [])
  })

beforeAll(async () => {
  await admin.unsafe(`CREATE DATABASE "${name}"`)
  await admin.unsafe(`CREATE DATABASE "${pushedName}"`)
  await admin.unsafe(`CREATE DATABASE "${previousName}"`)
  sql = client(name)
  await migrate(sql)
  // Running again must be a no-op.
  await migrate(sql)
  const seed = readFileSync(
    new URL('../tests/fixtures/seed.sql', import.meta.url),
    'utf8'
  ).replaceAll('user_3LFVN7yEgn8eAU4XqJzSXvo2oqd', kyle)
  await sql.unsafe(seed)
})

afterAll(async () => {
  await Promise.all(clients.map((connection) => connection.end({ timeout: 1 })))
  for (const db of [name, pushedName, previousName])
    await admin.unsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`)
  await admin.end()
})

test('the baseline leaves a database created by drizzle-kit push untouched', async () => {
  const pushed = client(pushedName)
  // Production predates migrations; stand in for it with a differently shaped table.
  await pushed.unsafe(
    'CREATE TABLE "user" (id uuid PRIMARY KEY, "clerkId" varchar NOT NULL, onboarded boolean)'
  )
  await migrate(pushed)
  const tables = await pushed`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT LIKE 'auth\\_%'
    ORDER BY tablename`
  // Besides the existing table, only new auth and profile-photo tables appear.
  expect(tables.map((row) => row.tablename)).toEqual(['user', 'user_profile'])
  // The Better Auth link is added and the legacy Clerk id is dropped (0004).
  const columns = await pushed`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'user' ORDER BY ordinal_position`
  expect(columns.map((row) => row.column_name)).toEqual([
    'id',
    'onboarded',
    'auth_user_id'
  ])
  const journal =
    await pushed`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`
  expect(journal[0].n).toBe(6)
})

test('dropping the Clerk id keeps linked members on a database at 0003_profile', async () => {
  const previous = client(previousName)
  // Stop the migration history at 0003, as on production before this change.
  const folder = mkdtempSync(join(tmpdir(), 'datepot-0003-'))
  try {
    const source = new URL('../drizzle', import.meta.url).pathname
    cpSync(source, folder, { recursive: true })
    const journalPath = join(folder, 'meta/_journal.json')
    const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
    journal.entries = journal.entries.filter(
      (entry: { idx: number }) => entry.idx <= 3
    )
    writeFileSync(journalPath, JSON.stringify(journal))
    await migrateDrizzle(orm(previous), {
      migrationsFolder: folder,
      migrationsSchema: 'drizzle',
      migrationsTable: '__drizzle_migrations'
    })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  await previous`
    INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
    VALUES ('auth-kyle', 'Kyle', 'kyle@example.com', true, now(), now())`
  await previous`
    INSERT INTO "user" (id, name, username, "clerkId", auth_user_id)
    VALUES (${kyle}, 'Kyle', 'kyle', 'user_legacy', 'auth-kyle')`
  await migrate(previous)
  const rows =
    await previous`SELECT id, name, username, auth_user_id FROM "user"`
  expect([...rows]).toEqual([
    { id: kyle, name: 'Kyle', username: 'kyle', auth_user_id: 'auth-kyle' }
  ])
  const legacy = await previous`
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user' AND column_name = 'clerkId'`
  expect(legacy).toHaveLength(0)
})

test('signed-out requests are rejected', async () => {
  await expect(caller(null).beer.list()).rejects.toMatchObject({
    code: 'UNAUTHORIZED'
  })
})

test('a signed-in user without a group is told so', async () => {
  await expect(caller(randomUUID()).users.me()).rejects.toMatchObject({
    code: 'FORBIDDEN'
  })
})

test('lists show only the member’s own group, with averaged ratings', async () => {
  const beers = await caller(kyle).beer.list()
  expect(beers.map((beer) => beer.name).sort()).toEqual(['Faith', 'Old Stout'])
  const rated = beers.find((beer) => beer.id === faith)!
  expect(rated).toMatchObject({ avgWankyness: 3, avgTaste: 4, avgRating: 3.5 })
  const users = await caller(kyle).users.group()
  expect(users.map((user) => user.name).sort()).toEqual([
    'Test Kyle',
    'Test Partner'
  ])
})

test('another group’s records cannot be read, changed or archived', async () => {
  const me = caller(kyle)
  await expect(me.beer.get(strangerBeer)).rejects.toMatchObject({
    code: 'NOT_FOUND'
  })
  await expect(me.beer.ratings(strangerBeer)).rejects.toMatchObject({
    code: 'NOT_FOUND'
  })
  await expect(
    me.beer.save({
      id: strangerBeer,
      name: 'Hijacked',
      abv: 1,
      archive: false,
      breweries: [],
      beerTypes: []
    })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(me.beer.archive(strangerBeer)).rejects.toMatchObject({
    code: 'NOT_FOUND'
  })
  const [row] =
    await sql`SELECT name, archive, "userGroupId" FROM beer WHERE id = ${strangerBeer}`
  expect(row).toEqual({
    name: "Someone Else's Beer",
    archive: false,
    userGroupId: '99999999-9999-4999-8999-999999999999'
  })
})

test('every kind of record is private to its group', async () => {
  const stranger = caller('99999999-9999-4999-8999-999999999998')
  const grindsmith = '55555555-5555-4555-8555-555555555561'
  const ladyBird = '55555555-5555-4555-8555-555555555571'
  const rudys = '55555555-5555-4555-8555-555555555581'
  const crazyGolf = '55555555-5555-4555-8555-555555555591'
  const blue = '55555555-5555-4555-8555-5555555555a1'
  const [coffeeRating] =
    await sql`SELECT id FROM "coffeeRating" WHERE "coffeeId" = ${grindsmith}`
  const [beerRating] =
    await sql`SELECT id FROM "beerRating" WHERE "beerId" = ${faith} LIMIT 1`
  const before = await sql`
    SELECT name, archive FROM coffee WHERE id = ${grindsmith}
    UNION ALL SELECT name, archive FROM film WHERE id = ${ladyBird}
    UNION ALL SELECT name, archive FROM restaurant WHERE id = ${rudys}
    UNION ALL SELECT name, archive FROM activity WHERE id = ${crazyGolf}
    UNION ALL SELECT name, archive FROM vinyl WHERE id = ${blue}`
  expect(before).toHaveLength(5)

  const attempts: [string, () => Promise<unknown>][] = [
    ['coffee.get', () => stranger.coffee.get(grindsmith)],
    ['coffee.ratings', () => stranger.coffee.ratings(grindsmith)],
    [
      'coffee.save',
      () =>
        stranger.coffee.save({ id: grindsmith, name: 'Hijacked', address: '' })
    ],
    ['coffee.archive', () => stranger.coffee.archive(grindsmith)],
    [
      'coffee.saveRating',
      () =>
        stranger.coffee.saveRating({
          id: '',
          coffeeId: grindsmith,
          userId: '99999999-9999-4999-8999-999999999998',
          experience: 1,
          taste: 1
        })
    ],
    [
      'coffee.deleteRating',
      () => stranger.coffee.deleteRating(coffeeRating.id)
    ],
    ['beer.deleteRating', () => stranger.beer.deleteRating(beerRating.id)],
    ['film.get', () => stranger.film.get(ladyBird)],
    [
      'film.save',
      () =>
        stranger.film.save({
          id: ladyBird,
          name: 'Hijacked',
          addedDate: new Date('2026-01-05'),
          releaseDate: new Date('2017-11-03'),
          runTime: 1,
          directors: [],
          genres: [],
          platforms: []
        })
    ],
    ['film.archive', () => stranger.film.archive(ladyBird)],
    ['restaurant.get', () => stranger.restaurant.get(rudys)],
    [
      'restaurant.save',
      () =>
        stranger.restaurant.save({
          id: rudys,
          name: 'Hijacked',
          address: '',
          cuisines: [],
          whens: []
        })
    ],
    [
      'restaurant.saveNotes',
      () =>
        stranger.restaurant.saveNotes({ restaurantId: rudys, notes: ['Hi'] })
    ],
    ['restaurant.archive', () => stranger.restaurant.archive(rudys)],
    ['activity.get', () => stranger.activity.get(crazyGolf)],
    [
      'activity.save',
      () =>
        stranger.activity.save({
          id: crazyGolf,
          name: 'Hijacked',
          address: '',
          expenseId: null
        })
    ],
    ['activity.archive', () => stranger.activity.archive(crazyGolf)],
    ['vinyl.get', () => stranger.vinyl.get(blue)],
    [
      'vinyl.save',
      () =>
        stranger.vinyl.save({ id: blue, name: 'Hijacked', artist: 'Nobody' })
    ],
    ['vinyl.archive', () => stranger.vinyl.archive(blue)]
  ]
  const outcomes: Record<string, string> = {}
  for (const [name, attempt] of attempts)
    outcomes[name] = await attempt().then(
      () => 'allowed',
      (error: { code?: string }) => error.code ?? 'unknown error'
    )
  expect(outcomes).toEqual(
    Object.fromEntries(attempts.map(([name]) => [name, 'NOT_FOUND']))
  )

  const after = await sql`
    SELECT name, archive FROM coffee WHERE id = ${grindsmith}
    UNION ALL SELECT name, archive FROM film WHERE id = ${ladyBird}
    UNION ALL SELECT name, archive FROM restaurant WHERE id = ${rudys}
    UNION ALL SELECT name, archive FROM activity WHERE id = ${crazyGolf}
    UNION ALL SELECT name, archive FROM vinyl WHERE id = ${blue}`
  expect(after).toEqual(before)
  const ratings =
    await sql`SELECT count(*)::int AS count FROM "coffeeRating" WHERE id = ${coffeeRating.id}
      UNION ALL SELECT count(*)::int FROM "beerRating" WHERE id = ${beerRating.id}`
  expect(ratings.map((row) => row.count)).toEqual([1, 1])
  const [notes] =
    await sql`SELECT count(*)::int AS count FROM "restaurantNote" WHERE "restaurantId" = ${rudys}`
  expect(notes.count).toBe(0)
})

test('a record needs a name that is not just spaces', async () => {
  const me = caller(kyle)
  const attempts: [string, () => Promise<unknown>][] = [
    [
      'beer',
      () =>
        me.beer.save({
          id: '',
          name: '   ',
          abv: 1,
          breweries: [],
          beerTypes: []
        })
    ],
    ['coffee', () => me.coffee.save({ id: '', name: ' ', address: '' })],
    [
      'restaurant',
      () =>
        me.restaurant.save({
          id: '',
          name: '',
          address: '',
          cuisines: [],
          whens: []
        })
    ],
    [
      'activity',
      () =>
        me.activity.save({ id: '', name: '\t', address: '', expenseId: null })
    ],
    [
      'vinyl name',
      () => me.vinyl.save({ id: '', name: ' ', artist: 'Joni Mitchell' })
    ],
    [
      'vinyl artist',
      () => me.vinyl.save({ id: '', name: 'Hejira', artist: '  ' })
    ]
  ]
  const outcomes: Record<string, string> = {}
  for (const [name, attempt] of attempts)
    outcomes[name] = await attempt().then(
      () => 'saved',
      (error: { code?: string }) => error.code ?? 'unknown error'
    )
  expect(outcomes).toEqual(
    Object.fromEntries(attempts.map(([name]) => [name, 'BAD_REQUEST']))
  )
  const [blank] = await sql`
    SELECT (SELECT count(*) FROM beer WHERE trim(name) = '')
      + (SELECT count(*) FROM coffee WHERE trim(name) = '')
      + (SELECT count(*) FROM restaurant WHERE trim(name) = '')
      + (SELECT count(*) FROM activity WHERE trim(name) = '')
      + (SELECT count(*) FROM vinyl WHERE trim(name) = '' OR trim(artist) = '') AS count`
  expect(Number(blank.count)).toBe(0)
})

test('saving a beer replaces its breweries and types with the selection', async () => {
  const me = caller(kyle)
  await me.beer.save({
    id: faith,
    name: 'Faith',
    abv: 5.4,
    archive: false,
    breweries: [cloudwater],
    beerTypes: []
  })
  expect(await me.beer.get(faith)).toMatchObject({
    breweries: [cloudwater],
    beerTypes: []
  })
  await me.beer.save({
    id: faith,
    name: 'Faith',
    abv: 5.4,
    archive: false,
    breweries: [northernMonk, cloudwater],
    beerTypes: [ipa]
  })
  const beer = await me.beer.get(faith)
  expect(beer.breweries.sort()).toEqual([northernMonk, cloudwater].sort())
  expect(beer.beerTypes).toEqual([ipa])
})

test('a new beer belongs to the member’s group and records who added it', async () => {
  const me = caller(kyle)
  const beer = await me.beer.save({
    id: '',
    name: 'Fresh Pale',
    abv: 4.2,
    archive: false,
    breweries: [northernMonk],
    beerTypes: []
  })
  expect(beer).toMatchObject({
    userGroupId: '11111111-1111-4111-8111-111111111111',
    addedById: '22222222-2222-4222-8222-222222222221'
  })
  await me.beer.archive(beer.id)
  expect((await me.beer.list()).some((row) => row.id === beer.id)).toBe(false)
})

test('ratings must come from group members and use half-star steps', async () => {
  const me = caller(kyle)
  const rating = await me.beer.saveRating({
    id: '',
    beerId: faith,
    userId: partnerId,
    wankyness: 1.5,
    taste: 2.5
  })
  expect(rating).toMatchObject({
    beerId: faith,
    userId: partnerId,
    wankyness: 1.5,
    taste: 2.5
  })
  expect(
    (await me.beer.ratings(faith)).find((row) => row.id === rating.id)
  ).toMatchObject({ wankyness: 1.5, taste: 2.5 })
  const coffeeId = '55555555-5555-4555-8555-555555555561'
  const coffeeRating = await me.coffee.saveRating({
    id: '',
    coffeeId,
    userId: partnerId,
    experience: 3.5,
    taste: 4.5
  })
  expect(
    (await me.coffee.ratings(coffeeId)).find(
      (row) => row.id === coffeeRating.id
    )
  ).toMatchObject({ experience: 3.5, taste: 4.5 })
  await me.coffee.deleteRating(coffeeRating.id)
  await expect(
    me.beer.saveRating({
      id: '',
      beerId: faith,
      userId: '99999999-9999-4999-8999-999999999998',
      wankyness: 1,
      taste: 1
    })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(
    me.beer.saveRating({
      id: '',
      beerId: faith,
      userId: partnerId,
      wankyness: 1.25,
      taste: 1
    })
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await me.beer.deleteRating(rating.id)
  expect(
    (await me.beer.ratings(faith)).some((row) => row.id === rating.id)
  ).toBe(false)
})

test('unknown legacy ABV and unvisited holiday dates stay unknown', async () => {
  const me = caller(kyle)
  const beer = await me.beer.save({
    id: '',
    name: 'Unknown ABV',
    abv: null,
    archive: false,
    breweries: [],
    beerTypes: []
  })
  expect((await me.beer.get(beer.id)).abv).toBeNull()
  await me.beer.archive(beer.id)
  const holidayId = randomUUID()
  await sql`INSERT INTO holiday (id, city, country, "dateBeen")
    VALUES (${holidayId}, 'Unvisited', 'Unknown', NULL)`
  const [holiday] =
    await sql`SELECT "dateBeen" FROM holiday WHERE id = ${holidayId}`
  expect(holiday.dateBeen).toBeNull()
  await sql`DELETE FROM holiday WHERE id = ${holidayId}`
})

test('films keep their dates and list the names it searches on', async () => {
  const me = caller(kyle)
  const film = await me.film.save({
    id: '',
    name: 'Past Lives',
    archive: false,
    addedDate: new Date('2026-10-01T00:00:00Z'),
    releaseDate: new Date('2023-06-02T00:00:00Z'),
    runTime: 106,
    watched: false,
    directors: ['44444444-4444-4444-8444-444444444481'],
    genres: [
      '44444444-4444-4444-8444-444444444491',
      '44444444-4444-4444-8444-444444444492'
    ],
    platforms: []
  })
  const saved = await me.film.get(film.id)
  expect(saved.releaseDate).toBeInstanceOf(Date)
  expect(saved.releaseDate.toISOString()).toBe('2023-06-02T00:00:00.000Z')
  const listed = (await me.film.list()).find((row) => row.id === film.id)!
  expect(listed.directors).toEqual(['Greta Gerwig'])
  expect(listed.genres.sort()).toEqual(['Comedy', 'Drama'])
})

test('places are scoped to the group and geocoding stays server-side', async () => {
  const me = caller(kyle)
  const restaurant = await me.restaurant.save({
    id: '',
    name: 'Cafe',
    address: 'Manchester',
    archive: false,
    cuisines: ['44444444-4444-4444-8444-444444444462'],
    whens: []
  })
  expect(await me.restaurant.get(restaurant.id)).toMatchObject({
    cuisines: ['44444444-4444-4444-8444-444444444462'],
    notes: []
  })
  expect(await me.maps.lookup('Manchester')).toEqual([-2.24, 53.48])
  expect(await me.maps.lookup('')).toEqual([])
  await expect(
    caller('99999999-9999-4999-8999-999999999998').restaurant.get(restaurant.id)
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const vinyl = await me.vinyl.save({
    id: '',
    name: 'Hejira',
    artist: 'Joni Mitchell',
    archive: false,
    purchased: true
  })
  expect(vinyl.purchased).toBe(true)
})

test('restaurant notes are kept in order, replaced as a whole and private to the group', async () => {
  const me = caller(kyle)
  const stranger = caller('99999999-9999-4999-8999-999999999998')
  const restaurant = await me.restaurant.save({
    id: '',
    name: 'Noted',
    address: '',
    archive: false,
    cuisines: [],
    whens: [],
    notes: ['Book ahead', 'Try the pie']
  })
  // A note from before notes belonged to a restaurant is never shown.
  await sql`INSERT INTO "restaurantNote" (id, note) VALUES (${randomUUID()}, 'Orphan')`
  expect((await me.restaurant.get(restaurant.id)).notes).toEqual([
    'Book ahead',
    'Try the pie'
  ])

  expect(
    await me.restaurant.saveNotes({
      restaurantId: restaurant.id,
      notes: ['Try the pie', 'Cash only']
    })
  ).toEqual({ notes: ['Try the pie', 'Cash only'] })
  expect((await me.restaurant.get(restaurant.id)).notes).toEqual([
    'Try the pie',
    'Cash only'
  ])
  // Saving the form sends the full list too.
  await me.restaurant.save({
    id: restaurant.id,
    name: 'Noted',
    address: '',
    archive: false,
    cuisines: [],
    whens: [],
    notes: ['Cash only']
  })
  expect((await me.restaurant.get(restaurant.id)).notes).toEqual(['Cash only'])

  await expect(
    stranger.restaurant.saveNotes({
      restaurantId: restaurant.id,
      notes: ['Hijacked']
    })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(
    me.restaurant.saveNotes({ restaurantId: restaurant.id, notes: ['  '] })
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(
    me.restaurant.saveNotes({
      restaurantId: restaurant.id,
      notes: ['x'.repeat(1001)]
    })
  ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  expect((await me.restaurant.get(restaurant.id)).notes).toEqual(['Cash only'])
  const stored =
    await sql`SELECT note FROM "restaurantNote" WHERE "restaurantId" = ${restaurant.id}`
  expect(stored.map((row) => row.note)).toEqual(['Cash only'])
})

test('overlapping note saves leave one whole list, never both', async () => {
  const me = caller(kyle)
  const lists = [
    ['First A', 'First B'],
    ['Second A', 'Second B', 'Second C']
  ]
  const outcomes: string[] = []
  for (let round = 0; round < 20; round++) {
    const { id } = await me.restaurant.save({
      id: '',
      name: `Overlap ${round}`,
      address: '',
      cuisines: [],
      whens: []
    })
    await Promise.all([
      ...lists.map((notes) =>
        me.restaurant.saveNotes({ restaurantId: id, notes })
      ),
      me.restaurant.save({
        id,
        name: `Overlap ${round}`,
        address: '',
        cuisines: [],
        whens: [],
        notes: ['From the form']
      })
    ])
    outcomes.push((await me.restaurant.get(id)).notes.join(' | '))
  }
  const whole = new Set(
    [...lists, ['From the form']].map((notes) => notes.join(' | '))
  )
  expect(outcomes.filter((notes) => !whole.has(notes))).toEqual([])
})

test('/healthz reports the revision, or 503 when the database is down', async () => {
  const app = (checkHealth: () => Promise<void>) =>
    createApp({
      app: () => new Response('app'),
      checkHealth,
      origin: 'http://localhost:3000',
      revision: 'abc123'
    })
  const ok = await app(createHealthCheck(databaseUrl(name)))(
    new Request('http://localhost:3000/healthz')
  )
  expect(ok.status).toBe(200)
  expect(await ok.json()).toEqual({ ok: true, revision: 'abc123' })
  expect(ok.headers.get('X-Date-Pot-Revision')).toBe('abc123')
  expect(ok.headers.get('Cache-Control')).toBe('no-store')
  const down = await app(createHealthCheck(databaseUrl(name + '_missing')))(
    new Request('http://localhost:3000/healthz')
  )
  expect(down.status).toBe(503)
  const crossSite = await app(async () => {})(
    new Request('http://localhost:3000/api/trpc/beer.list', {
      headers: { origin: 'https://evil.example' }
    })
  )
  expect(crossSite.status).toBe(403)
})
