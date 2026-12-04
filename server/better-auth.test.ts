// Better Auth against a disposable PostgreSQL database: sign-in methods, open
// sign-up, mail protections, redirect safety, the route allowlist, profile
// photos and member provisioning.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { hashPassword } from 'better-auth/crypto'
import postgres from 'postgres'
import sharp from 'sharp'
import { database, migrate, orm, type Database } from '../src/server/db'
import { authAccount, authUser } from '../src/server/db/auth-schema'
import { createDatePotAuth } from '../src/server/auth-factory'
import { createAuthRouteHandler } from '../src/server/auth-route'
import { betterAuthIdentity, resolveAppUser } from '../src/server/app-user'
import { createTrpcHandler } from '../src/server/trpc-handler'
import { createProfileHandler } from '../src/server/profile-handler'
import { createApp, requestBodyLimit, serverBodyLimit } from './app'

if (!process.env.TEST_DATABASE_URL)
  throw new Error(
    'TEST_DATABASE_URL must identify a disposable test PostgreSQL service'
  )
const admin = postgres(process.env.TEST_DATABASE_URL, {
  max: 1,
  connect_timeout: 2,
  onnotice: () => {}
})
const name = 'datepot_auth_' + randomUUID().replaceAll('-', '').slice(0, 10)
const origin = 'https://thedatepot.auth.test'
const secret = randomUUID() + randomUUID()
const kyleId = '22222222-2222-4222-8222-222222222221'
let sql: Database
let fixtureNumber = 0
let seededUsers: string[] = []

beforeAll(async () => {
  await admin.unsafe(`CREATE DATABASE "${name}"`)
  const url = new URL(process.env.TEST_DATABASE_URL!)
  url.pathname = '/' + name
  sql = database(url.toString())
  // Production predates the auth tables: seed existing members first, then add
  // the Better Auth migration on top of their rows.
  await migrate(sql)
  await sql.unsafe(
    readFileSync(new URL('../tests/fixtures/seed.sql', import.meta.url), 'utf8')
  )
  seededUsers = (await sql`SELECT id FROM "user"`).map((row) => row.id)
})

afterAll(async () => {
  await sql.end({ timeout: 1 })
  await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
  await admin.end()
})

async function resetAuth() {
  await sql`UPDATE "user" SET auth_user_id = NULL`
  // Members provisioned by earlier tests go; the seeded ones stay.
  await sql`DELETE FROM "userGroups" WHERE "userId" NOT IN ${sql(seededUsers)}`
  await sql`DELETE FROM "user" WHERE id NOT IN ${sql(seededUsers)}`
  await sql`DELETE FROM auth_user`
  await sql`DELETE FROM auth_verification`
  await sql`DELETE FROM auth_rate_limit`
  await sql`DELETE FROM auth_email_limit`
}

async function authFixture({
  allowedEmails = [] as string[],
  dailyEmailLimit = 40
} = {}) {
  await resetAuth()
  const db = orm(sql)
  const codes = new Map<string, string>()
  const links: { email: string; kind: string; url: string }[] = []
  const auth = createDatePotAuth(
    db,
    { baseURL: origin, secret, allowedEmails, dailyEmailLimit },
    async (email, otp) => {
      codes.set(email, otp)
    },
    async (email, kind, url) => {
      links.push({ email, kind, url })
    }
  )
  const ip = `203.0.113.${++fixtureNumber}`
  const request = (
    path: string,
    body?: unknown,
    cookie = '',
    extra: Record<string, string> = {}
  ) =>
    auth.handler(
      new Request(origin + '/api/auth' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': ip,
          Cookie: cookie,
          ...extra
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
    )
  const trpc = createTrpcHandler(
    db,
    betterAuthIdentity(db, auth, allowedEmails),
    async () => []
  )
  const call = async (procedure: string, cookie: string) => {
    const response = await trpc(
      new Request(origin + '/api/trpc/' + procedure, {
        headers: { Cookie: cookie }
      })
    )
    const body = await response.json()
    return { status: response.status, data: body.result?.data?.json }
  }
  return { auth, db, codes, links, request, call, ip }
}

function mergeCookies(response: Response, prior = '') {
  const values = new Map(
    prior
      .split('; ')
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf('=')
        return [part.slice(0, index), part.slice(index + 1)]
      })
  )
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(';')[0]
    const index = pair.indexOf('=')
    values.set(pair.slice(0, index), pair.slice(index + 1))
  }
  return [...values].map(([key, value]) => key + '=' + value).join('; ')
}

async function signInWithCode(
  fixture: Awaited<ReturnType<typeof authFixture>>,
  email: string
) {
  const sent = await fixture.request('/email-otp/send-verification-otp', {
    email,
    type: 'sign-in'
  })
  expect(sent.status).toBe(200)
  const response = await fixture.request('/sign-in/email-otp', {
    email,
    otp: fixture.codes.get(email.trim().toLowerCase())
  })
  expect(response.status).toBe(200)
  return {
    cookie: mergeCookies(response),
    user: (await response.clone().json()).user as { id: string; email: string }
  }
}

test('the migration is additive: existing members keep their rows', async () => {
  const [kyle] =
    await sql`SELECT id, name, username, auth_user_id FROM "user" WHERE id = ${kyleId}`
  expect(kyle).toEqual({
    id: kyleId,
    name: 'Test Kyle',
    username: 'testkyle',
    auth_user_id: null
  })
  const [link] = await sql`
    SELECT is_nullable FROM information_schema.columns
    WHERE table_name = 'user' AND column_name = 'auth_user_id'`
  expect(link!.is_nullable).toBe('YES')
  const tables = await sql`
    SELECT tablename FROM pg_tables WHERE tablename LIKE 'auth\\_%' ORDER BY 1`
  expect(tables.map((row) => row.tablename)).toEqual([
    'auth_account',
    'auth_email_limit',
    'auth_passkey',
    'auth_rate_limit',
    'auth_session',
    'auth_user',
    'auth_verification'
  ])
})

test('email-code sign-in is hashed and single-use, and a new member gets a row and a pot of their own', async () => {
  const fixture = await authFixture()
  const sent = await fixture.request('/email-otp/send-verification-otp', {
    email: ' New.Person@Example.com ',
    type: 'sign-in'
  })
  expect(sent.status).toBe(200)
  const otp = fixture.codes.get('new.person@example.com')!
  expect(otp).toMatch(/^\d{6}$/)
  const [stored] = await sql`SELECT identifier, value FROM auth_verification`
  expect(stored.identifier).toBe('sign-in-otp-new.person@example.com')
  expect(stored.value).toBe(
    createHmac('sha256', secret)
      .update('datepot-email-otp:' + otp)
      .digest('hex') + ':0'
  )
  const signedIn = await fixture.request('/sign-in/email-otp', {
    email: 'new.person@example.com',
    otp
  })
  expect(signedIn.status).toBe(200)
  const cookies = signedIn.headers.getSetCookie().join(';')
  expect(cookies).toMatch(/__Secure-datepot-auth\.session_token=/)
  expect(cookies).toMatch(/HttpOnly/i)
  expect(cookies).toMatch(/SameSite=Lax/i)
  expect(cookies).not.toMatch(/Domain=/i)
  const cookie = mergeCookies(signedIn)
  // Concurrent first requests still provision exactly one member.
  const [first, second] = await Promise.all([
    fixture.call('users.me', cookie),
    fixture.call('users.me', cookie)
  ])
  expect(first.status).toBe(200)
  expect(second.data).toEqual(first.data)
  const rows = await sql`
    SELECT u.name, u.username, u.bio, g."groupId"
    FROM "user" u JOIN "userGroups" g ON g."userId" = u.id
    WHERE u.auth_user_id = ${(await signedIn.json()).user.id}`
  expect([...rows]).toEqual([
    {
      name: 'new.person',
      username: 'new.person@example.com',
      bio: '',
      groupId: first.data.groupId
    }
  ])
  // Their pot starts empty and never shows another group's records.
  expect((await fixture.call('beer.list', cookie)).data).toEqual([])
  // Codes are single-use.
  expect(
    (
      await fixture.request('/sign-in/email-otp', {
        email: 'new.person@example.com',
        otp
      })
    ).status
  ).toBe(400)
  expect((await fixture.request('/sign-out', {}, cookie)).status).toBe(200)
  expect((await fixture.call('users.me', cookie)).status).toBe(401)
})

test('mail has a per-recipient cooldown and an app-wide budget', async () => {
  const fixture = await authFixture({ dailyEmailLimit: 2 })
  const send = (email: string) =>
    fixture.request('/email-otp/send-verification-otp', {
      email,
      type: 'sign-in'
    })
  expect((await send('a@example.com')).status).toBe(200)
  // A throttled recipient gets the same answer as any address that gets no mail.
  expect((await send('A@example.com')).status).toBe(200)
  expect(fixture.codes.size).toBe(1)
  expect((await send('b@example.com')).status).toBe(200)
  // Clear the per-IP endpoint limit (3 a minute) so only the mail budget applies.
  await sql`DELETE FROM auth_rate_limit`
  // The third recipient hits the app-wide daily budget.
  expect((await send('c@example.com')).status).toBe(429)
  expect([...fixture.codes.keys()]).toEqual(['a@example.com', 'b@example.com'])
  await sql`DELETE FROM auth_rate_limit`
  const cross = await fixture.request(
    '/email-otp/send-verification-otp',
    { email: 'd@example.com', type: 'sign-in' },
    '',
    { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' }
  )
  expect(cross.status).toBe(403)
})

test('a throttled allowlisted address gets the same answer as an unlisted one', async () => {
  const fixture = await authFixture({ allowedEmails: ['admin@example.com'] })
  const endpoints = [
    ['/email-otp/send-verification-otp', { type: 'sign-in' }],
    ['/sign-in/magic-link', { callbackURL: '/' }],
    ['/request-password-reset', { redirectTo: '/auth/reset-password' }]
  ] as const
  const answer = async (path: string, extra: object, email: string) => {
    // Keep the per-IP endpoint limit out of the comparison.
    await sql`DELETE FROM auth_rate_limit`
    const response = await fixture.request(path, { email, ...extra })
    return { status: response.status, body: await response.text() }
  }
  expect(
    (await answer(endpoints[0][0], endpoints[0][1], 'admin@example.com')).status
  ).toBe(200)
  const code = fixture.codes.get('admin@example.com')
  expect(code).toBeTruthy()
  for (const [path, extra] of endpoints) {
    const throttled = await answer(path, extra, 'admin@example.com')
    const unlisted = await answer(path, extra, 'stranger@example.com')
    expect(throttled, path).toEqual(unlisted)
    expect(throttled.status, path).toBe(200)
  }
  // Nothing more was sent or charged, and the first code still works.
  expect(fixture.links.length).toBe(0)
  expect(fixture.codes.get('admin@example.com')).toBe(code)
  const [global] =
    await sql`SELECT count FROM auth_email_limit WHERE key = 'global:day'`
  expect(global.count).toBe(1)
  await sql`DELETE FROM auth_rate_limit`
  expect(
    (
      await fixture.request('/sign-in/email-otp', {
        email: 'admin@example.com',
        otp: code
      })
    ).status
  ).toBe(200)
})

test('with open sign-up, a throttled address looks like one that gets no mail', async () => {
  const fixture = await authFixture()
  const throttle = async (email: string) => {
    const recipient = createHash('sha256').update(email).digest('hex')
    await sql`INSERT INTO auth_email_limit (key, count, window_started_at) VALUES (${`recipient:${recipient}:minute`}, 1, now())`
  }
  // An address with an account and a used-up cooldown, against one with no account.
  await signInWithCode(fixture, 'member@example.com')
  await sql`DELETE FROM auth_rate_limit`
  const reset = async (email: string) => {
    await sql`DELETE FROM auth_rate_limit`
    const response = await fixture.request('/request-password-reset', {
      email,
      redirectTo: '/auth/reset-password'
    })
    return { status: response.status, body: await response.text() }
  }
  const throttled = await reset('member@example.com')
  expect(throttled).toEqual(await reset('nobody@example.com'))
  expect(throttled.status).toBe(200)
  expect(fixture.links.length).toBe(0)
  // A sign-up whose confirmation email is throttled still answers as usual,
  // sends nothing and spends nothing.
  await sql`DELETE FROM auth_email_limit`
  await throttle('newbie@example.com')
  await sql`DELETE FROM auth_rate_limit`
  const signUp = await fixture.request('/sign-up/email', {
    email: 'newbie@example.com',
    password: 'correct horse battery staple',
    name: 'Newbie'
  })
  expect(signUp.status).toBe(200)
  expect(fixture.links.length).toBe(0)
  expect(
    (await sql`SELECT key FROM auth_email_limit WHERE key = 'global:day'`)
      .length
  ).toBe(0)
})

test('requests that send no email do not spend the shared mail budget', async () => {
  const fixture = await authFixture({ dailyEmailLimit: 1 })
  // Open sign-up has no allowlist, so these reach Better Auth, which sends
  // nothing for addresses without an account.
  for (const email of [
    'ghost1@example.com',
    'ghost2@example.com',
    'ghost3@example.com'
  ]) {
    await sql`DELETE FROM auth_rate_limit`
    expect(
      (
        await fixture.request('/request-password-reset', {
          email,
          redirectTo: '/auth/reset-password'
        })
      ).status
    ).toBe(200)
  }
  await sql`DELETE FROM auth_rate_limit`
  expect(
    (
      await fixture.request('/send-verification-email', {
        email: 'ghost4@example.com',
        callbackURL: '/'
      })
    ).status
  ).toBe(200)
  expect(fixture.links.length).toBe(0)
  expect(
    (await sql`SELECT key FROM auth_email_limit WHERE key = 'global:day'`)
      .length
  ).toBe(0)
  // The one email the budget allows still goes to a real sign-in.
  await sql`DELETE FROM auth_rate_limit`
  await signInWithCode(fixture, 'member@example.com')
})

test('with AUTH_ALLOWED_EMAILS set, only listed addresses get mail or accounts, and removal revokes access', async () => {
  const fixture = await authFixture({ allowedEmails: ['member@example.com'] })
  for (const [path, body] of [
    [
      '/email-otp/send-verification-otp',
      { email: 'outsider@example.com', type: 'sign-in' }
    ],
    [
      '/sign-in/magic-link',
      { email: 'outsider@example.com', callbackURL: '/' }
    ],
    [
      '/request-password-reset',
      { email: 'outsider@example.com', redirectTo: '/auth/reset-password' }
    ]
  ] as const) {
    const response = await fixture.request(path, body)
    expect(response.status).toBe(200)
  }
  expect(fixture.codes.size).toBe(0)
  expect(fixture.links.length).toBe(0)
  expect((await sql`SELECT id FROM auth_verification`).length).toBe(0)
  const signUp = await fixture.request('/sign-up/email', {
    email: 'member@example.com',
    password: 'correct horse battery staple',
    name: 'Member'
  })
  expect(signUp.status).toBe(400)
  const { cookie } = await signInWithCode(fixture, 'member@example.com')
  expect((await fixture.call('users.me', cookie)).status).toBe(200)
  // The same session no longer authorizes once the address leaves the list.
  const narrowed = createTrpcHandler(
    fixture.db,
    betterAuthIdentity(fixture.db, fixture.auth, ['someone-else@example.com']),
    async () => []
  )
  const revoked = await narrowed(
    new Request(origin + '/api/trpc/users.me', { headers: { Cookie: cookie } })
  )
  expect(revoked.status).toBe(401)
  const count =
    await sql`SELECT count(*)::int AS n FROM auth_user WHERE email = 'outsider@example.com'`
  expect(count[0].n).toBe(0)
})

async function credentialUser(
  db: Awaited<ReturnType<typeof authFixture>>['db'],
  email: string,
  password: string,
  emailVerified = true
) {
  const id = randomUUID()
  await db
    .insert(authUser)
    .values({ id, name: 'Fixture', email, emailVerified })
  await db.insert(authAccount).values({
    id: randomUUID(),
    accountId: id,
    providerId: 'credential',
    userId: id,
    password: await hashPassword(password)
  })
  return id
}

const sessionsFor = async (userId: string) =>
  (await sql`SELECT 1 FROM auth_session WHERE user_id = ${userId}`).length

test('sign-in is refused, without starting a session, for addresses outside the allowlist or unverified', async () => {
  const fixture = await authFixture({ allowedEmails: ['member@example.com'] })
  const password = 'Disposable Password123!'
  const removed = await credentialUser(
    fixture.db,
    'removed@example.com',
    password
  )
  const unverified = await credentialUser(
    fixture.db,
    'member@example.com',
    password,
    false
  )
  // A wrong password still gets the ordinary answer, so the refusal below
  // reveals nothing to someone who does not hold the credential.
  expect(
    (
      await fixture.request('/sign-in/email', {
        email: 'removed@example.com',
        password: 'not-the-password'
      })
    ).status
  ).toBe(401)
  // Better Auth refuses unverified passwords itself ("Email not verified");
  // the session hook is what stops the address outside the allowlist.
  for (const [email, userId, message] of [
    ['removed@example.com', removed, 'This account does not have access.'],
    ['member@example.com', unverified, 'Email not verified']
  ] as const) {
    await sql`DELETE FROM auth_rate_limit`
    const refused = await fixture.request('/sign-in/email', { email, password })
    expect(refused.status).toBe(403)
    expect((await refused.json()).message).toBe(message)
    expect(mergeCookies(refused)).not.toContain('session_token=')
    expect(await sessionsFor(userId)).toBe(0)
  }

  // Removing an address revokes sign-in for an account that used to work.
  await sql`UPDATE auth_user SET email_verified = true WHERE id = ${unverified}`
  await sql`DELETE FROM auth_rate_limit`
  expect(
    (
      await fixture.request('/sign-in/email', {
        email: 'member@example.com',
        password
      })
    ).status
  ).toBe(200)
  const narrowed = createDatePotAuth(
    fixture.db,
    {
      baseURL: origin,
      secret,
      allowedEmails: ['someone-else@example.com'],
      dailyEmailLimit: 40
    },
    async () => {}
  )
  const revoked = await narrowed.handler(
    new Request(origin + '/api/auth/sign-in/email', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.' + ++fixtureNumber
      },
      body: JSON.stringify({ email: 'member@example.com', password })
    })
  )
  expect(revoked.status).toBe(403)
  expect((await revoked.json()).message).toBe(
    'This account does not have access.'
  )
  expect(mergeCookies(revoked)).not.toContain('session_token=')
  expect(await sessionsFor(unverified)).toBe(1)
})

test('with open sign-up, any verified address still signs in with a password', async () => {
  const fixture = await authFixture()
  const password = 'Disposable Password123!'
  const verified = await credentialUser(
    fixture.db,
    'anyone@example.com',
    password
  )
  const unverified = await credentialUser(
    fixture.db,
    'pending@example.com',
    password,
    false
  )
  const signedIn = await fixture.request('/sign-in/email', {
    email: 'anyone@example.com',
    password
  })
  expect(signedIn.status).toBe(200)
  const cookie = mergeCookies(signedIn)
  expect(cookie).toContain('session_token=')
  expect(await sessionsFor(verified)).toBe(1)
  expect((await fixture.call('users.me', cookie)).status).toBe(200)
  // Open sign-up still needs a confirmed email.
  const refused = await fixture.request('/sign-in/email', {
    email: 'pending@example.com',
    password
  })
  expect(refused.status).toBe(403)
  expect(mergeCookies(refused)).not.toContain('session_token=')
  expect(await sessionsFor(unverified)).toBe(0)
})

test('open password sign-up requires a confirmed email and never reveals existing accounts', async () => {
  const fixture = await authFixture()
  const password = 'correct horse battery staple'
  for (const callbackURL of [
    'https://attacker.example/',
    '//attacker.example/'
  ])
    expect(
      (
        await fixture.request('/sign-up/email', {
          email: 'joiner@example.com',
          password,
          name: 'Joiner',
          callbackURL
        })
      ).status
    ).toBe(403)
  // Profile fields only: no client-chosen image or verification flag.
  expect(
    (
      await fixture.request('/sign-up/email', {
        email: 'joiner@example.com',
        password,
        name: 'Joiner',
        image: 'https://attacker.example/pixel.png'
      })
    ).status
  ).toBe(400)
  // Three refused attempts used this IP's sign-up allowance (3 a minute).
  await sql`DELETE FROM auth_rate_limit`
  const signUp = await fixture.request('/sign-up/email', {
    email: 'Joiner@Example.com',
    password,
    name: 'Joiner',
    callbackURL: '/'
  })
  expect(signUp.status).toBe(200)
  expect((await signUp.json()).token).toBeNull()
  expect(fixture.links.map(({ email, kind }) => [email, kind])).toEqual([
    ['joiner@example.com', 'verify-email']
  ])
  // Unconfirmed accounts cannot sign in with their password.
  const early = await fixture.request('/sign-in/email', {
    email: 'joiner@example.com',
    password
  })
  expect(early.status).toBe(403)
  // A second sign-up for the same address gets the same generic answer.
  await sql`DELETE FROM auth_email_limit`
  await sql`DELETE FROM auth_rate_limit`
  const duplicate = await fixture.request('/sign-up/email', {
    email: 'joiner@example.com',
    password: password + ' again',
    name: 'Someone else'
  })
  expect(duplicate.status).toBe(200)
  expect((await duplicate.json()).token).toBeNull()
  expect(fixture.links.length).toBe(1)
  // Confirming signs in and lands back on this site.
  const verify = new URL(fixture.links[0]!.url)
  expect(verify.origin).toBe(origin)
  const confirmed = await fixture.auth.handler(
    new Request(verify, {
      headers: { 'CF-Connecting-IP': fixture.ip },
      redirect: 'manual'
    })
  )
  expect(confirmed.status).toBe(302)
  expect(confirmed.headers.get('location')).toBe('/')
  const cookie = mergeCookies(confirmed)
  const me = await fixture.call('users.me', cookie)
  expect(me.status).toBe(200)
  const [row] =
    await sql`SELECT name, username FROM "user" WHERE id = ${me.data.id}`
  expect(row).toEqual({ name: 'Joiner', username: 'joiner@example.com' })
  const signedIn = await fixture.request('/sign-in/email', {
    email: 'joiner@example.com',
    password
  })
  expect(signedIn.status).toBe(200)
})

test('an unconfirmed password sign-up cannot capture an address its owner later proves by code', async () => {
  const fixture = await authFixture()
  const attacker = 'attacker controlled password'
  expect(
    (
      await fixture.request('/sign-up/email', {
        email: 'victim@example.com',
        password: attacker,
        name: 'Victim'
      })
    ).status
  ).toBe(200)
  await sql`DELETE FROM auth_email_limit`
  await signInWithCode(fixture, 'victim@example.com')
  expect(
    (
      await fixture.request('/sign-in/email', {
        email: 'victim@example.com',
        password: attacker
      })
    ).status
  ).toBe(401)
})

test('reset links are single-use, set a password and reject off-site redirects', async () => {
  const fixture = await authFixture()
  const password = 'correct horse battery staple'
  const { user } = await signInWithCode(fixture, 'resetter@example.com')
  expect(
    (
      await fixture.request('/sign-in/email', {
        email: 'resetter@example.com',
        password
      })
    ).status
  ).toBe(401)
  // The sign-in code used this address's one-a-minute allowance: the answer
  // stays generic, but no reset email is sent.
  expect(
    (
      await fixture.request('/request-password-reset', {
        email: 'resetter@example.com',
        redirectTo: '/auth/reset-password'
      })
    ).status
  ).toBe(200)
  expect(fixture.links.length).toBe(0)
  await sql`DELETE FROM auth_email_limit`
  await sql`DELETE FROM auth_verification WHERE identifier LIKE 'reset-password:%'`
  expect(
    (
      await fixture.request('/request-password-reset', {
        email: 'resetter@example.com',
        redirectTo: 'https://attacker.example/reset'
      })
    ).status
  ).toBe(403)
  // Two attempts used most of this IP's reset allowance (3 a minute).
  await sql`DELETE FROM auth_rate_limit`
  for (const email of ['nobody@example.com', 'RESETTER@example.com '])
    expect(
      (
        await fixture.request('/request-password-reset', {
          email,
          redirectTo: '/auth/reset-password'
        })
      ).status
    ).toBe(200)
  expect(fixture.links.map(({ email, kind }) => [email, kind])).toEqual([
    ['resetter@example.com', 'reset-password']
  ])
  const token = new URL(fixture.links[0]!.url).pathname.split('/').at(-1)!
  const [record] =
    await sql`SELECT identifier FROM auth_verification WHERE identifier LIKE 'reset-password:%'`
  expect(record.identifier).toBe('reset-password:' + token)
  expect(
    (await fixture.request('/reset-password', { newPassword: 'short', token }))
      .status
  ).toBe(400)
  expect(
    (await fixture.request('/reset-password', { newPassword: password, token }))
      .status
  ).toBe(200)
  expect(
    (
      await fixture.request('/reset-password', {
        newPassword: password + '!',
        token
      })
    ).status
  ).toBe(400)
  const signedIn = await fixture.request('/sign-in/email', {
    email: 'resetter@example.com',
    password
  })
  expect(signedIn.status).toBe(200)
  expect((await signedIn.json()).user.id).toBe(user.id)
})

test('magic links refuse off-site callbacks, verify once and return to this site', async () => {
  const fixture = await authFixture()
  for (const callbackURL of [
    'https://attacker.example/',
    '//attacker.example/',
    '/.//attacker.example/',
    '/\t/attacker.example/',
    '/\\attacker.example/'
  ]) {
    await sql`DELETE FROM auth_rate_limit`
    const response = await fixture.request('/sign-in/magic-link', {
      email: 'linker@example.com',
      callbackURL
    })
    expect(response.status, JSON.stringify(callbackURL)).toBe(403)
  }
  expect(fixture.links.length).toBe(0)
  await sql`DELETE FROM auth_rate_limit`
  expect(
    (
      await fixture.request('/sign-in/magic-link', {
        email: 'linker@example.com',
        callbackURL: origin + '/beers'
      })
    ).status
  ).toBe(200)
  const magic = new URL(fixture.links[0]!.url)
  expect(magic.origin).toBe(origin)
  expect(fixture.links[0]!.kind).toBe('magic-link')
  const verify = () =>
    fixture.auth.handler(
      new Request(magic, {
        headers: { 'CF-Connecting-IP': fixture.ip },
        redirect: 'manual'
      })
    )
  // A tampered link cannot redirect off-site, and refusing it spends nothing.
  for (const target of ['https://attacker.example/', '/.//attacker.example/']) {
    const tampered = new URL(magic)
    tampered.searchParams.set('callbackURL', target)
    const refused = await fixture.auth.handler(
      new Request(tampered, {
        headers: { 'CF-Connecting-IP': fixture.ip },
        redirect: 'manual'
      })
    )
    expect(refused.status).toBe(403)
  }
  const verified = await verify()
  expect(verified.status).toBe(302)
  expect(verified.headers.get('location')).toBe(origin + '/beers')
  const cookie = mergeCookies(verified)
  expect((await fixture.call('users.me', cookie)).status).toBe(200)
  const replay = await verify()
  expect(mergeCookies(replay)).not.toContain('session_token')
})

test('profile updates change names only and sync the name other members see', async () => {
  const fixture = await authFixture()
  const { cookie } = await signInWithCode(fixture, 'renamer@example.com')
  const me = await fixture.call('users.me', cookie)
  const update = (body: unknown, extra: Record<string, string> = {}) =>
    fixture.request('/update-user', body, cookie, extra)
  expect(
    (await update({ image: 'https://attacker.example/x.png' })).status
  ).toBe(400)
  expect((await update({ emailVerified: false })).status).toBe(400)
  expect(
    (await update({ name: 'Cross' }, { Origin: 'https://evil.example' })).status
  ).toBe(403)
  expect(
    (await update({ name: 'Renamed', givenName: 'Ren', familyName: null }))
      .status
  ).toBe(200)
  const [row] = await sql`SELECT name FROM "user" WHERE id = ${me.data.id}`
  expect(row.name).toBe('Renamed')
  const [account] =
    await sql`SELECT given_name, family_name, image FROM auth_user WHERE email = 'renamer@example.com'`
  expect(account).toEqual({ given_name: 'Ren', family_name: '', image: null })
})

test('profile photos are bounded, re-encoded without EXIF, private to their owner and removable', async () => {
  const fixture = await authFixture()
  const owner = await signInWithCode(fixture, 'photo@example.com')
  const other = await signInWithCode(fixture, 'other@example.com')
  const handler = createProfileHandler(fixture.db, {
    origin,
    allowedEmails: [],
    getSession: (headers) => fixture.auth.api.getSession({ headers })
  })
  const image = await sharp({
    create: { width: 64, height: 32, channels: 3, background: '#8844ff' }
  })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Artist: 'Metadata to strip' } } })
    .toBuffer()
  expect((await sharp(image).metadata()).exif).toBeDefined()
  const avatar = (
    method = 'GET',
    body?: BodyInit,
    type = 'image/jpeg',
    cookie = owner.cookie,
    extra: Record<string, string> = {}
  ) =>
    handler(
      new Request(origin + '/api/profile/avatar', {
        method,
        body,
        headers: {
          Origin: origin,
          Cookie: cookie,
          'Content-Type': type,
          ...extra
        }
      })
    )
  const bytes = new Uint8Array(image)
  expect((await avatar('GET', undefined, 'image/jpeg', '')).status).toBe(401)
  expect((await avatar('PUT', bytes, 'image/jpeg', '')).status).toBe(401)
  expect((await avatar('DELETE', undefined, 'image/jpeg', '')).status).toBe(401)
  expect(
    (
      await avatar('PUT', bytes, 'image/jpeg', owner.cookie, {
        Origin: 'https://evil.example'
      })
    ).status
  ).toBe(403)
  expect(
    (
      await avatar('PUT', bytes, 'image/jpeg', owner.cookie, {
        'Sec-Fetch-Site': 'cross-site'
      })
    ).status
  ).toBe(403)
  expect((await avatar('PATCH', bytes)).status).toBe(405)
  // Non-images are refused by type and, when mislabelled, by signature.
  expect(
    (await avatar('PUT', '<svg onload="alert(1)"/>', 'image/svg+xml')).status
  ).toBe(415)
  expect(
    (await avatar('PUT', '<svg onload="alert(1)"/>', 'image/png')).status
  ).toBe(400)
  expect((await avatar('PUT', 'GIF89a not allowed', 'image/jpeg')).status).toBe(
    400
  )
  // A valid signature on a truncated image is still unreadable.
  expect(
    (await avatar('PUT', new Uint8Array(image.subarray(0, 40)))).status
  ).toBe(400)
  const oversized = new Uint8Array(2 * 1024 * 1024 + 1)
  oversized.set([0xff, 0xd8, 0xff])
  expect((await avatar('PUT', oversized)).status).toBe(413)
  expect((await sql`SELECT count(*)::int AS n FROM user_profile`)[0].n).toBe(0)

  const first = await avatar('PUT', bytes)
  expect(first.status).toBe(200)
  expect(first.headers.get('Cache-Control')).toBe('no-store')
  const { image: initial } = (await first.json()) as { image: string }
  expect(initial).toMatch(/^\/api\/profile\/avatar\?v=[0-9a-f-]{36}$/)
  const picture = await avatar()
  expect(picture.status).toBe(200)
  expect(picture.headers.get('Content-Type')).toBe('image/jpeg')
  expect(picture.headers.get('Cache-Control')).toBe('no-store')
  expect(picture.headers.get('X-Content-Type-Options')).toBe('nosniff')
  expect(picture.headers.get('Cross-Origin-Resource-Policy')).toBe(
    'same-origin'
  )
  const stored = Buffer.from(await picture.arrayBuffer())
  const metadata = await sharp(stored).metadata()
  expect(metadata.format).toBe('jpeg')
  expect([metadata.width, metadata.height]).toEqual([256, 256])
  expect(metadata.exif).toBeUndefined()
  expect(stored.includes(Buffer.from('Metadata to strip'))).toBe(false)
  // The session's image is the server-owned URL; update-user may only confirm it.
  const [account] =
    await sql`SELECT image FROM auth_user WHERE id = ${owner.user.id}`
  expect(account.image).toBe(initial)
  expect(
    (await fixture.request('/update-user', { image: initial }, owner.cookie))
      .status
  ).toBe(200)
  expect(
    (await fixture.request('/update-user', { image: null }, owner.cookie))
      .status
  ).toBe(400)
  expect(
    (await fixture.request('/update-user', { image: initial }, other.cookie))
      .status
  ).toBe(400)
  // Another member gets only their own (absent) photo, whatever the URL says.
  const otherRead = await handler(
    new Request(origin + initial, { headers: { Cookie: other.cookie } })
  )
  expect(otherRead.status).toBe(404)
  expect(otherRead.headers.get('Content-Type')).not.toBe('image/jpeg')

  // Replacing changes the stored image and its version.
  const png = await sharp({
    create: { width: 300, height: 600, channels: 4, background: '#00ff0080' }
  })
    .png()
    .toBuffer()
  const second = await avatar('PUT', new Uint8Array(png), 'image/png')
  expect(second.status).toBe(200)
  const { image: replaced } = (await second.json()) as { image: string }
  expect(replaced).not.toBe(initial)
  const [updated] =
    await sql`SELECT image FROM auth_user WHERE id = ${owner.user.id}`
  expect(updated.image).toBe(replaced)
  const replacedBytes = Buffer.from(await (await avatar()).arrayBuffer())
  expect(replacedBytes.equals(stored)).toBe(false)
  expect((await sharp(replacedBytes).metadata()).format).toBe('jpeg')
  expect(
    (await fixture.request('/update-user', { image: initial }, owner.cookie))
      .status
  ).toBe(400)

  // Removing clears both the photo and the account image.
  const removed = await avatar('DELETE')
  expect(removed.status).toBe(200)
  expect(await removed.json()).toEqual({ image: null })
  expect((await avatar()).status).toBe(404)
  const [cleared] =
    await sql`SELECT image FROM auth_user WHERE id = ${owner.user.id}`
  expect(cleared.image).toBeNull()
  expect(
    (await fixture.request('/update-user', { image: null }, owner.cookie))
      .status
  ).toBe(200)
  // Deleting the account deletes its photo row.
  await avatar('PUT', bytes)
  await sql`DELETE FROM auth_user WHERE id = ${owner.user.id}`
  expect((await sql`SELECT count(*)::int AS n FROM user_profile`)[0].n).toBe(0)
})

test('profile photos need a verified email that is still on a configured allowlist', async () => {
  const fixture = await authFixture({ allowedEmails: ['listed@example.com'] })
  const { cookie } = await signInWithCode(fixture, 'listed@example.com')
  const image = new Uint8Array(
    await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#000' }
    })
      .jpeg()
      .toBuffer()
  )
  const put = (allowedEmails: string[]) =>
    createProfileHandler(fixture.db, {
      origin,
      allowedEmails,
      getSession: (headers) => fixture.auth.api.getSession({ headers })
    })(
      new Request(origin + '/api/profile/avatar', {
        method: 'PUT',
        body: image,
        headers: {
          Origin: origin,
          Cookie: cookie,
          'Content-Type': 'image/jpeg'
        }
      })
    )
  expect((await put(['listed@example.com'])).status).toBe(200)
  // Removing the address from the list revokes the same session.
  expect((await put(['someone-else@example.com'])).status).toBe(403)
  // An unverified account is refused even with open sign-up.
  const unverified = createProfileHandler(fixture.db, {
    origin,
    allowedEmails: [],
    getSession: async () => ({
      user: { id: 'unverified', email: 'new@example.com', emailVerified: false }
    })
  })
  expect(
    (await unverified(new Request(origin + '/api/profile/avatar'))).status
  ).toBe(403)
})

test('the photo route is forwarded by the server', async () => {
  const app = createApp({
    app: () => new Response('app'),
    checkHealth: async () => {},
    origin,
    revision: 'test'
  })
  expect(
    await (await app(new Request(origin + '/api/profile/avatar'))).text()
  ).toBe('app')
  expect((await app(new Request(origin + '/api/profile/other'))).status).toBe(
    404
  )
  // Only the photo route accepts bodies above the 64 KB server-wide limit.
  const body = (path: string, size: number) =>
    app(
      new Request(origin + path, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Length': String(size) },
        body: new Uint8Array(size)
      })
    )
  expect(
    (await body('/api/trpc/beers.save', requestBodyLimit + 1)).status
  ).toBe(413)
  expect(
    (await body('/api/auth/sign-in/email', requestBodyLimit + 1)).status
  ).toBe(413)
  expect(await (await body('/api/trpc/beers.save', 1024)).text()).toBe('app')
  expect(await (await body('/api/profile/avatar', 1024 * 1024)).text()).toBe(
    'app'
  )
  expect(serverBodyLimit).toBeGreaterThan(2 * 1024 * 1024)
})

test('the app exposes only the allowlisted auth endpoints, including open sign-up', async () => {
  const fixture = await authFixture()
  const handler = createAuthRouteHandler(() => fixture.auth)
  const post = (path: string, method = 'POST') =>
    handler(
      new Request(origin + '/api/auth' + path, {
        method,
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.' + ++fixtureNumber
        },
        body: method === 'POST' ? '{}' : undefined
      })
    )
  for (const path of [
    '/sign-up/email',
    '/sign-in/email',
    '/sign-in/magic-link',
    '/request-password-reset',
    '/reset-password',
    '/send-verification-email'
  ])
    expect((await post(path)).status, path).not.toBe(404)
  for (const path of ['/get-session', '/list-accounts', '/verify-email'])
    expect((await post(path, 'GET')).status, path).not.toBe(404)
  for (const path of [
    '/email-otp/get-verification-otp',
    '/email-otp/send-verification-otp/../../delete-user',
    '/delete-user',
    '/change-email',
    '/list-sessions'
  ])
    expect((await post(path)).status, path).toBe(404)
  // The Bun server forwards /api/auth/* to the app instead of 404ing it.
  const app = createApp({
    app: () => new Response('app'),
    checkHealth: async () => {},
    origin,
    revision: 'test'
  })
  expect(
    await (await app(new Request(origin + '/api/auth/get-session'))).text()
  ).toBe('app')
  expect((await app(new Request(origin + '/api/other'))).status).toBe(404)
})

test('a linked member resolves by auth_user_id and keeps their pot', async () => {
  const fixture = await authFixture()
  const { cookie, user } = await signInWithCode(fixture, 'kyle@example.com')
  await sql`UPDATE "user" SET auth_user_id = ${user.id} WHERE id = ${kyleId}`
  const me = await fixture.call('users.me', cookie)
  expect(me.status).toBe(200)
  expect(me.data.id).toBe(kyleId)
  expect((await sql`SELECT count(*)::int AS n FROM "user"`)[0].n).toBe(
    seededUsers.length
  )
  expect(
    ((await fixture.call('beer.list', cookie)).data as { name: string }[])
      .map((beer) => beer.name)
      .sort()
  ).toEqual(['Faith', 'Old Stout'])
  expect((await fixture.call('users.me', '')).status).toBe(401)
})

test('resolveAppUser reuses a linked row instead of creating another', async () => {
  await resetAuth()
  const db = orm(sql)
  await sql`INSERT INTO auth_user (id, name, email, email_verified) VALUES ('ba_kyle', 'Kyle', 'k@example.com', true)`
  await sql`UPDATE "user" SET auth_user_id = 'ba_kyle' WHERE id = ${kyleId}`
  expect(
    await resolveAppUser(db, {
      id: 'ba_kyle',
      email: 'k@example.com',
      name: 'Kyle'
    })
  ).toBe(kyleId)
  expect((await sql`SELECT count(*)::int AS n FROM "user"`)[0].n).toBe(3)
})
