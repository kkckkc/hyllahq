# Development

## Local setup

Follow the [quick start](../README.md#getting-started) to run HyllaHQ on Node.js 26 and pnpm 11.
SQLite works out of the box. Docker is optional for [PostgreSQL](#database), and FFmpeg and Poppler are
optional for [video and PDF thumbnails](deployment.md#asset-thumbnails).

The web app runs on http://localhost:5180 and proxies `/api` to the server on port 3100.
`pnpm dev` also starts the [job server](jobs.md).

### Bootstrap and demo data

Bootstrap resets the database, creates the platform administrator with the supplied credentials, and
loads the demo workspace. Stop `pnpm dev` first and run bootstrap only against a development database.

Both `pnpm bootstrap` and `create-admin` read `packages/server/.env.bootstrap` by default.
Use `--setup-file <path>` to read another file or `--no-setup-file` to skip it. Git ignores
`packages/server/.env.bootstrap`. The file accepts these `KEY=value` settings.

| Setting            | Option       | Notes                                                                  |
| ------------------ | ------------ | ---------------------------------------------------------------------- |
| `ADMIN_USERNAME`   | `--username` | Required                                                               |
| `ADMIN_PASSWORD`   | `--password` | Required; 12+ characters with a number or symbol                       |
| `ADMIN_EMAIL`      | `--email`    |                                                                        |
| `DEMO_AI_PROVIDER` |              | `openai` or `openrouter`; required when another `DEMO_AI_` one is set  |
| `DEMO_AI_MODEL`    |              | The provider's default when left out                                   |
| `DEMO_AI_API_KEY`  |              | Stored encrypted; needs `AI_ENCRYPTION_KEY` in `packages/server/.env`  |
| `DEMO_AI_BASE_URL` |              | An OpenAI-compatible endpoint; only for `openai`, and needs an API key |
| `DEMO_AI_ENABLED`  |              | `true` (default) or `false`                                            |

Options win over environment variables (including `packages/server/.env`), which win over the file.
Bootstrap stores the AI settings in the demo workspace, as when they are saved under Settings → AI.
Mistakes in the settings are reported before the database is reset.

The demo includes 105 product models plus variants, brand and material records, Retail and Trade
assortments (the web shop sells the Retail one), three category trees, English and Swedish values, and sample rules that write, propose and
check values, one of them paused and one a draft. Four sample photos are available
in the asset library and on their products when file storage is configured. Bootstrap reuses the
same storage keys for those photos and skips media with in-memory storage.

The demo has an import source, ERP, for files with the columns `Item number`, `Net weight`, `Origin` and
`Carton quantity`; it matches products on their ERP identifier, and is listed under Import & export → Sources.

The demo also has four delivery targets that need no credentials: a JSON download, a CSV price list and a
JSON sync with photos for the web shop, and a Swedish CSV download for the print catalogue. Use "Deliver
now" to try them. The price list and the sync write to `price-list` and `shop-sync` below
[`DEV_DELIVERY_DIR`](#developer-tooling), which is `packages/server/data/deliveries` with `pnpm dev`. The sync has
an hourly schedule that starts paused.

Five releases are published, cancelled, scheduled (two weeks ahead) or ready to confirm. They go to three more
targets, which only take releases. `pnpm bootstrap --no-releases` leaves both out, as the UI tests do.

Use `pnpm bootstrap --dataset test` with the same development database and admin options to load
the compact catalog used by automated API tests, with five product models and their nine variants.

The following local accounts all use the demo password `Cedar-trail-62`. Bootstrap prints the
actual usernames if it needs to add a suffix to avoid a collision.

| Username               | Workspace access                                |
| ---------------------- | ----------------------------------------------- |
| `demo-workspace-admin` | Workspace administration                        |
| `demo-editor`          | Catalog editing                                 |
| `demo-viewer`          | Read-only catalog access                        |
| `demo-translator`      | Swedish (`sv-SE`) editing in the Retail catalog |

## Database

SQLite is the default and needs no setup. For PostgreSQL, run `docker compose up -d` and set
`DB_DRIVER=postgres` and `DATABASE_URL` in `packages/server/.env`. See [PostgreSQL tests](#postgresql-tests)
for the contract suite.

Migrations are applied when the server (or bootstrap) starts. To change the schema, add both
`NNN_name.sqlite.sql` and `NNN_name.postgres.sql` in `packages/server/src/db/migrations`. Never
edit an applied migration.

## Packages

| Package               | Contents                                    |
| --------------------- | ------------------------------------------- |
| `packages/api-types`  | oRPC contracts and Zod schemas              |
| `packages/server`     | h3 + oRPC API server, auth, database        |
| `packages/components` | UI components, theming and Storybook        |
| `packages/job-server` | Worker for background and recurring jobs    |
| `packages/web`        | React + Vite client (TanStack Router/Query) |

## UI components

`packages/components` wraps [Base UI](https://base-ui.com) with CSS modules. Import each component
from its own path, for example `@hyllahq/components/Button`, and load
`@hyllahq/components/tokens.css` before any component.

Parts are styled by class; variants by data attributes (`data-variant`, `data-tone`, `data-size`).
Design tokens and both themes are in `src/tokens.css`. Browse the components with `pnpm storybook`
(http://localhost:6006).

Text in the danger colour uses `--color-danger-text`. `--color-danger-fg` is only for text on
`--color-danger-bg`. `pnpm lint` checks both.

Text takes its size from its role. `pnpm lint` fails on any other font size:

| Token                 | Use for                                                        |
| --------------------- | -------------------------------------------------------------- |
| `--font-size-title`   | Page titles, and the name of a record                          |
| `--font-size-heading` | Titles of sections, cards, panels and dialogs                  |
| `--font-size`         | Body text, table cells, controls and minor headings            |
| `--font-size-label`   | Field labels                                                   |
| `--font-size-hint`    | Hints, metadata, codes, captions, counts and table heads       |
| `--font-size-badge`   | Badges, chips, tags, avatar initials, small caps above a title |
| `--font-size-figure`  | Large numbers on dashboards                                    |

Plain `h1` to `h4` elements have a size already. The shared components set the size of their own parts, so a screen
does not change it; use their `size` property for a smaller or larger control.

Buttons in `DialogActions` and `AlertDialogActions` come from `@hyllahq/components/DialogButtons`,
which sets their look by role. Place them in this order:

| Button            | Use for                                                                          |
| ----------------- | -------------------------------------------------------------------------------- |
| `DialogRemove`    | Removing what the dialog edits; set apart at the start edge                      |
| `DialogCancel`    | Cancel, or Close beside another action                                           |
| `DialogSecondary` | An alternative or a step on the way, such as Preview or Save as draft            |
| `DialogConfirm`   | What the dialog is for, or its only action. `destructive` when something is lost |

## Interface languages

Each user chooses an interface language, a time zone and a number and date format on their account
page. Product content languages (locales) are separate.

UI texts are messages in `packages/web/src/i18n/en/<area>.ts`, read with `t('area.key')`; dates and
numbers are written with `format()`. What the server writes to people (emails, notifications and job
names) is in `packages/server/src/i18n`. `pnpm lint` fails on text written straight into the UI.

To add a language: add it to `UI_LANGUAGES` in `packages/api-types/src/preferences.ts`, copy the
Swedish catalogs of both packages (the types and tests require every message), register them in
`i18n.ts` and `translator.ts`, and name it in `AccountPage.tsx`.

## Developer tooling

Set these in `packages/server/.env`. The server refuses to start with any of them set when
`NODE_ENV=production`.

| Variable                            | Effect                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| `DEV_API_DELAY_MS`                  | Adds this delay to every API request, to expose loading states and races          |
| `DEV_API_DELAY_VARIANCE_MS`         | Random ± variation applied to the delay                                           |
| `DEV_USER_SWITCHER_ENABLED=true`    | Enables "Switch user (dev)" for local developers                                  |
| `DEV_USER_SWITCHER_KEY`             | Required when the switcher is enabled. Generate one with `openssl rand -hex 32`   |
| `DEV_USER_SWITCHER_TRUSTED_PROXIES` | Comma-separated IPs or CIDRs of proxies the switcher trusts for `X-Forwarded-For` |
| `DEV_DELIVERY_DIR`                  | Offers the delivery method "Local folder", which writes below this folder         |

With `DEV_DELIVERY_DIR` a delivery target can write its files to disk, to look at what is sent without
running a receiver. It takes the formats that SFTP takes and gets the same files. `pnpm dev` sets the
folder to `packages/server/data/deliveries` (in `packages/server/.env.development`, which `.env`
overrides); an empty `DEV_DELIVERY_DIR=` turns the method off. Relative paths start in
`packages/server`. A target can name a subfolder, and otherwise gets
`targets/<workspace>/<channel>/<target id>`. The delivery history shows the path. The job server, which
writes the files, needs the setting too, and also refuses it in production.

For `pnpm dev`, set `DEV_USER_SWITCHER_TRUSTED_PROXIES=127.0.0.1` for the Vite proxy. Open
`http://localhost:5180`, sign in, and open **Switch user (dev)** from the user menu or the workspace
chooser. Enter the developer key to switch to any active person without their password. The browser
keeps the key in memory until the tab reloads. A successful switch reloads open HyllaHQ tabs. To
switch again, open the switcher and re-enter the developer key.

To disable the switcher, unset `DEV_USER_SWITCHER_ENABLED` or set it to `false` and restart the
server. Startup revokes sessions marked as issued by the switcher, including their access and
refresh tokens. Regular sign-ins keep their sessions. Sessions issued before the server tracked
their origin follow the regular expiration policy.

For direct API access, connect from loopback and send the key in `X-Dev-Switcher-Key` on the user list
and switch requests. A connection from an address listed as a trusted proxy must supply a valid
`X-Forwarded-For` chain ending at a loopback client when resolved from the server outward. Configure
the first proxy to replace incoming `X-Forwarded-For` with the address it observes. Vite does this
for `pnpm dev`. Leave the proxy list empty for direct-only development. This setting is independent
of `TRUSTED_PROXIES`, which is used by normal authentication.

## Commands

```bash
pnpm lint               # Biome, repository lint checks and TypeScript
pnpm format
pnpm test               # unit tests
pnpm test:db            # tests that set up a database (*.db.test.ts)
pnpm test:all           # both
pnpm test:db-contract   # set TEST_DATABASE_URL to also cover PostgreSQL
pnpm load-test          # performance with a large catalog
pnpm build
```

Performance targets, the load test and current results are in [Performance](performance.md).

## E2E tests

`pnpm test:e2e:api` starts the real server on a freshly seeded database, on SQLite and, when
`TEST_DATABASE_URL` is set, PostgreSQL (the tables of that database are dropped, so use the test database described under [PostgreSQL tests](#postgresql-tests)). `pnpm test:e2e:ui`
runs Playwright against the seeded demo data; it starts the server (port 3190, own SQLite file) and
web app (port 5190) itself. Run `pnpm --filter @hyllahq/e2e exec playwright install chromium` once.
The UI tests are not part of CI yet.

## PostgreSQL tests

Use a database that is only for tests, with its own role that has `CREATEDB`, so that the tests
never touch development data. With the local PostgreSQL on port 5432:

```bash
TEST_DATABASE_URL=postgresql://hyllahq_test:hyllahq_test@localhost:5432/hyllahq_test pnpm test:db-contract
```

Append a file name such as `variants.contract.test.ts` to run one file. The suite uses SQLite alone
when `TEST_DATABASE_URL` is unset. PostgreSQL runs take one test file at a time, to keep the load
down. To create the role and database once:

```sql
CREATE ROLE hyllahq_test LOGIN PASSWORD 'hyllahq_test' CREATEDB;
CREATE DATABASE hyllahq_test OWNER hyllahq_test;
```

With the compose database instead, use `postgresql://hyllahq:hyllahq@localhost:5433/hyllahq`.

The database contract tests (`packages/server/src/db/contract-tests/*.contract.test.ts`) run every
repository against SQLite (in memory) and, when `TEST_DATABASE_URL` is set, PostgreSQL. CI requires
it to be set.

To keep them fast, migrations are not run per test:

1. A vitest global setup (`contract-tests/globalSetup.ts`) creates a template database, `hh_tpl_<id>`,
   and applies all migrations to it once per run. It is dropped when the run ends.
2. Tests reuse a clone of the template within each test file, restoring the migrated tables before
   each use. The global setup drops the clones at the end of the run.
3. `seededTestDatabase()` keeps a separate snapshot of the populated tables for each fixture, so
   repeated tests can restore the seed data instead of creating it again.

Requirements and behaviour:

- The role in `TEST_DATABASE_URL` needs `CREATEDB` (or superuser), and PostgreSQL 13+ is required.
  The global setup fails with a clear message if the role lacks it. The compose and CI users are
  fine as they are.
- The tests only create and drop their own `hh_tpl_*` and `test_*` databases; existing data in the
  database named in the URL is left alone.
- A killed run can leave `hh_tpl_*` or `test_*` databases behind. Stale templates are swept at the
  start of the next run; remove leftover `test_*` databases by hand (`DROP DATABASE ... WITH (FORCE)`).
- If a test file runs without the global setup, it falls back to creating a schema per test and
  migrating it (slower, but it works).
- Adding a migration needs no test changes: the template is rebuilt on every run.

The e2e API tests (`pnpm test:e2e:api`) do not use the template; they start the real server against
the database in `TEST_DATABASE_URL`.

The file storage contract tests also cover S3 when `TEST_S3_ENDPOINT` is set; with the compose
S3Mock, `TEST_S3_ENDPOINT=http://localhost:9090 pnpm test`.

## CI

Pull requests get a unit test coverage comment (`pnpm test:coverage`, compared with the latest run
on `main`). A `Security` workflow runs `pnpm audit` and, on pull requests, the GitHub dependency
review; Dependabot opens weekly update PRs for npm packages, GitHub Actions and Docker.
