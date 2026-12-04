# HyllaHQ

HyllaHQ PIM

## Requirements

- Node.js 26 (see `.nvmrc`)
- pnpm 11
- Optionally Docker, for PostgreSQL

## Getting started

```bash
pnpm install
cp packages/server/.env.example packages/server/.env   # then set JWT_SECRET
pnpm bootstrap --username admin --password <password>  # creates the first user
pnpm dev
```

The web app runs on http://localhost:5180 and proxies `/api` to the server on port 3100.

## Database

SQLite is the default and needs no setup. For PostgreSQL, run `docker compose up -d` and set
`DB_DRIVER=postgres` and `DATABASE_URL` in `packages/server/.env`.

Migrations are applied when the server (or bootstrap) starts. To change the schema, add both
`NNN_name.sqlite.sql` and `NNN_name.postgres.sql` in `packages/server/src/db/migrations`. Never
edit an applied migration.

## Packages

| Package              | Contents                                  |
|----------------------|-------------------------------------------|
| `packages/api-types` | oRPC contracts and Zod schemas            |
| `packages/server`    | h3 + oRPC API server, auth, database      |
| `packages/components` | UI components, theming and Storybook     |
| `packages/job-server` | Worker for background and recurring jobs  |
| `packages/web`       | React + Vite client (TanStack Router/Query) |

## UI components

`packages/components` wraps [Base UI](https://base-ui.com) with CSS modules. Import each component
from its own path, for example `@hyllahq/components/Button`, and load
`@hyllahq/components/tokens.css` before any component.

Parts are styled by class; variants by data attributes (`data-variant`, `data-tone`, `data-size`).
Design tokens and both themes are in `src/tokens.css`. Browse the components with `pnpm storybook`
(http://localhost:6006).

## Authentication

`AUTH_MODE` selects the provider; only `local` (username and password) exists so far. Providers
implement `AuthProvider` and are registered in `packages/server/src/auth/authProviderRegistry.ts`.
Sessions are JWTs in httpOnly cookies, with single-use refresh tokens.

### Login protection

| Failed logins counted by | Limit | Effect |
|---|---|---|
| account and client IP | 5 | locked 1 minute, doubling each time up to 1 hour |
| client IP | 20 in 15 minutes | blocked 15 minutes |
| account | 50 in 15 minutes | blocked 1 minute |

Blocked logins get status 429 with `Retry-After`. Counters start over after 24 hours without
attempts. IPv6 clients are counted per /64.

Behind a reverse proxy, list it in `TRUSTED_PROXIES` (IPs or CIDR ranges). Otherwise every user
appears to have the proxy's address and shares its limits.

Logins, failures, locks and refresh token reuse are stored in `auth_security_event` and deleted
after `SECURITY_EVENT_RETENTION_DAYS` (default 90) by a job, so only while a job server runs.

## Background jobs

`packages/job-server` runs background and recurring jobs. `pnpm dev` starts it; in a deployment run
`pnpm --filter @hyllahq/job-server start` next to the API server. It reads the same database
settings, from `packages/server/.env`.

Several job servers can share a database if each has its own `JOB_SERVER_ID`. With SQLite they must
run on the same host. Their clocks should be synchronised, as leases are compared against them.

A job is defined with `JobDefinition` and registered in `packages/job-server/src/main.ts`. Queue a
one-off run with `enqueueJob`; recurring schedules are listed in code. A run can execute more than
once (after a crash or timeout), so handlers must be safe to repeat and should stop when their
`signal` aborts. A failed run is retried after 1, 5 and 30 minutes, then every 2 hours, up to the
`maxAttempts` of the job or schedule (default 3).

Administrators can inspect `/api/jobs/servers`, `/api/jobs/schedules` and `/api/jobs/runs`, enable
or trigger schedules and cancel queued runs. Finished runs are deleted after
`JOB_RUN_RETENTION_DAYS` (default 30).

| Variable | Default |
|---|---|
| `JOB_SERVER_ID`, `JOB_SERVER_NAME` | host name |
| `JOB_SERVER_MAX_CONCURRENCY` | 2 |
| `JOB_SERVER_POLL_INTERVAL_MS` | 1000 |
| `JOB_SERVER_LEASE_DURATION_MS` | 30000 |
| `JOB_SERVER_HEARTBEAT_INTERVAL_MS` | 5000 |
| `JOB_SERVER_PING_INTERVAL_MS` | 30000 |
| `JOB_SERVER_JOB_TIMEOUT_MS` | 600000 |
| `JOB_SERVER_SHUTDOWN_TIMEOUT_MS` | 30000 |

## Development

```bash
pnpm lint           # Biome and TypeScript
pnpm format
pnpm test
pnpm test:db-contract   # set TEST_DATABASE_URL to also cover PostgreSQL
pnpm build
```

With the compose database, `TEST_DATABASE_URL=postgresql://hyllahq:hyllahq@localhost:5433/hyllahq`.
