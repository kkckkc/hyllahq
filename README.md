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
| `packages/web`       | React + Vite client (TanStack Router/Query) |

## Authentication

`AUTH_MODE` selects the provider; only `local` (username and password) exists so far. Providers
implement `AuthProvider` and are registered in `packages/server/src/auth/authProviderRegistry.ts`.
Sessions are JWTs in httpOnly cookies, with single-use refresh tokens.

## Development

```bash
pnpm lint           # Biome and TypeScript
pnpm format
pnpm test
pnpm test:db-contract   # set TEST_DATABASE_URL to also cover PostgreSQL
pnpm build
```

With the compose database, `TEST_DATABASE_URL=postgresql://hyllahq:hyllahq@localhost:5433/hyllahq`.
