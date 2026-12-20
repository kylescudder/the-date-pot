# The Date Pot

A collection of films to watch, places to eat, things to do, coffee shops to rate
and vinyls to buy with your loved one.

TanStack Start (React, Router, Query) with tRPC, Drizzle on PostgreSQL and
Better Auth, served by a small Bun server. Every record belongs to a group; the
server takes the member and group from the Better Auth session and scopes every
query to that group.

## Development

Use Bun 1.4.4, matching `.bun-version` and the Dockerfile.

```sh
bun install --frozen-lockfile
cp .env.example .env   # DATABASE_URL, APP_ORIGIN, Better Auth and Brevo settings
bun run db:migrate
bun run dev
```

Authentication is Better Auth (`BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`,
`BREVO_API_KEY` and `AUTH_EMAIL_FROM`). Sign-in pages live at `/auth/sign-in`,
and a verified account without a member row gets one and a pot of its own. A
member's `user` row links to their account through `auth_user_id`;
`tests/fixtures/seed.sql` sets up a local group. Sign-up is open unless
`AUTH_ALLOWED_EMAILS` is set, which closes it; see
[deploy/README.md](deploy/README.md#authentication) for the access model and
limits.

| Script                     | Purpose                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| `bun run typecheck`        | `tsc`                                                                                            |
| `bun run test`             | tRPC authorization, persistence and `/healthz` against Postgres (`TEST_DATABASE_URL`)            |
| `bun run test:connections` | The runtime role's connection budget                                                             |
| `bun run test:e2e`         | Playwright, signed in with a local test account (`E2E_USERNAME`, `E2E_PASSWORD`, `E2E_BASE_URL`) |
| `bun run build`            | Production build in `dist/`; `bun run start` serves it                                           |
| `bun run db:generate`      | New migration from `src/server/db/schema.ts`                                                     |
| `bun run db:migrate`       | Apply migrations (owner role only)                                                               |
| `bun run format`           | Prettier with the house style                                                                    |

`/healthz` returns `{"ok":true,"revision":"<sha>"}` once the database answers,
or 503 after 3 seconds. Every response carries `X-Date-Pot-Revision`.

The map on coffee, restaurant and activity pages needs `VITE_GOOGLE_MAPS_API_KEY`
at build time (a public, referrer-restricted key) and
`GOOGLE_MAPS_API_KEY_GEOCODING` at runtime; without them the map is not shown.

## Database

`drizzle/0000_baseline.sql` creates the schema on an empty database. The live
database predates Drizzle migrations, so on it the baseline only records itself
and changes nothing. The migration journal lives in the `drizzle` schema, which
the runtime role cannot read.

## Deployment

See [deploy/README.md](deploy/README.md) for the host, the release pipeline and
the one-off cutover from the old host.

## Self-contained browser tests

Run `bun install --frozen-lockfile`, install Chromium with
`bunx --no-install playwright install chromium`, then run `bun run test:e2e`.
Homebrew PostgreSQL tools (`brew install postgresql@18`) must be on PATH.
The harness creates a temporary local cluster, migrates it, seeds verified
throwaway accounts with random passwords (a member and a partner in the
fixture pot, a stranger in another pot, and an outsider in none), builds the
app, and signs in through the real password form. It stops and removes the cluster on completion.
No production accounts or stored credentials are needed.

Tests live permanently in `e2e/`. Reports are ignored artifacts.
`E2E_SKIP_BUILD=1` reuses a current build. `E2E_DATABASE_URL` may name a
disposable local database with the prefix in `e2e/run.ts`; migrations and
fixtures modify that database. On every external-database run the harness
recreates the `public` and `drizzle` schemas before migrating and seeding,
so retries start from clean fixtures. All data in those schemas is deleted;
never point it at valuable data.
Passkeys, real email delivery, Google Maps and production are not exercised.

Specs import `test` and `expect` from `e2e/fixtures.ts` (lint enforces it).
Each test sends its own `cf-connecting-ip`, the header the server takes the
client address from, so sign-in rate limits apply per test as they do per
visitor, rather than to one shared bucket for the whole suite.

## Test guards

A test run that passes with tests missing still fails:

- After a full `bun run test:e2e`, `e2e/verify-results.ts` fails the run if
  any test failed, was skipped or passed only on retry, or if fewer than
  `MINIMUM_TESTS` ran. Runs with Playwright arguments (a file, `-g`) select
  part of the suite and skip this check.
- `bun run test` writes JUnit reports to `state/test/`, and
  `tests/verify-unit-results.ts` applies the same rules to each suite, including
  a test file that runs no tests.
- `deploy/run_hook_tests.py` (Python hook tests) and
  `deploy/receiver/run-tests.sh` (Node receiver tests) fail on skipped, todo or
  missing tests as well as failures.
- Playwright refuses `test.only` in CI, and `bun run lint` rejects `.only`,
  `.skip`, `.todo` and `.fixme` in test files.

Raise the minimum counts when you add tests.
