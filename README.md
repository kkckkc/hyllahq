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
after `SECURITY_EVENT_RETENTION_DAYS` (default 90).

## Development

```bash
pnpm lint           # Biome and TypeScript
pnpm format
pnpm test
pnpm test:db-contract   # set TEST_DATABASE_URL to also cover PostgreSQL
pnpm build
```

With the compose database, `TEST_DATABASE_URL=postgresql://hyllahq:hyllahq@localhost:5433/hyllahq`.
