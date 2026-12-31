# HyllaHQ

HyllaHQ is a product information management (PIM) system. It is where a team models, enriches, checks and
publishes the data that describes its products, so that every channel gets complete and consistent content.

![The workspace home page: completeness per family, channel and locale, channel health and recent activity](docs/screenshots/home.png)

## What it does

- **Model anything.** Define entity types (product, brand, material, ...), families, attributes of many types
  (text, rich text, number, measurement, select, ...), variant levels, relations and category trees. Add
  required-value and validation rules per channel, and copy a whole data model between workspaces.
- **Edit with confidence.** Browse and filter records with faceted search and saved views, edit values by
  attribute group, work with variant trees that inherit values, edit many records at once in a spreadsheet-style
  grid, and merge duplicates. Every value records its source, and every change is kept in a version history and
  audit log. Edits can be proposed and approved before they are applied.
- **Sell in many markets.** Values can differ per language, catalog and channel, with fallback locales.
  Outdated translations are flagged, and a translation queue, glossary, translation memory and optional AI
  translation help you keep up.
- **Measure quality.** Completeness is scored per channel and locale, and shown as a heatmap on the home page.
  Content quality scores, spell-checking and anomaly detection point at what to fix first.
- **Manage assets.** A library of images, videos and documents, linked to records at any level of a variant
  tree, with usage tracking, duplicate detection, usage rights and an optional external DAM.
- **Use AI, with a person in charge.** Suggest values, extract them from images and PDFs, write alt text, classify
  into categories, tag images, find values that contradict each other and propose a data model from a sample file.
  Nothing is used until someone accepts it, and accepted values show where they came from.
- **Publish and exchange.** A complete REST API (with an OpenAPI document), bulk read and write, an MCP server
  for AI agents, CSV/Excel and BMEcat import, and channel exports and deliveries as JSON, CSV, BMEcat, Google
  Shopping and OpenAI feeds, with reshaping, validation and signed-off releases.
- **Collaborate.** Comments on records and single values, an inbox with notifications, task assignment, and a
  limited portal where outside suppliers deliver and correct their own product data.
- **Run it your way.** Multiple workspaces with role-based access, password or OpenID Connect sign-in,
  SQLite or PostgreSQL, background jobs, English and Swedish interfaces, and plugins that extend the data model.

The full list is in the [feature map](feature-maps/hyllahq.md).

![The product list with faceted filters, status tabs and a search over all values](docs/screenshots/products.png)

![A product record: values per attribute group, locale and channel, with coverage, provenance and comments beside them](docs/screenshots/product.png)

## Requirements

- Node.js 26 (see `.nvmrc`)
- pnpm 11
- Optionally Docker, for PostgreSQL
- Optionally FFmpeg (`ffmpeg`) and Poppler (`pdftoppm`) for video and PDF thumbnails

## Getting started

```bash
pnpm install
cp packages/server/.env.example packages/server/.env   # then set JWT_SECRET
cp packages/server/.env.bootstrap.example packages/server/.env.bootstrap   # then set ADMIN_PASSWORD
NODE_ENV=development pnpm bootstrap
pnpm dev
```

Bootstrap resets the database, creates the platform administrator with the supplied credentials, and
loads the demo workspace. Stop `pnpm dev` first and run bootstrap only against a development database.

Both `pnpm bootstrap` and `create-admin` read `packages/server/.env.bootstrap` when it exists, or the
file given with `--setup-file <path>`; `--no-setup-file` ignores it. It is ignored by git and takes
these `KEY=value` settings:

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

The web app runs on http://localhost:5180 and proxies `/api` to the server on port 3100.

## E2E tests

`pnpm test:e2e:api` starts the real server on a freshly seeded database, on SQLite and, when
`TEST_DATABASE_URL` is set, PostgreSQL (the tables of that database are dropped, so use the test database described under [PostgreSQL tests](#postgresql-tests)). `pnpm test:e2e:ui`
runs Playwright against the seeded demo data; it starts the server (port 3190, own SQLite file) and
web app (port 5190) itself. Run `pnpm --filter @hyllahq/e2e exec playwright install chromium` once.
The UI tests are not part of CI yet.

## CI

Pull requests get a unit test coverage comment (`pnpm test:coverage`, compared with the latest run
on `main`). A `Security` workflow runs `pnpm audit` and, on pull requests, the GitHub dependency
review; Dependabot opens weekly update PRs for npm packages, GitHub Actions and Docker.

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

## API

Everything is available through the REST API under `/api`; the OpenAPI document is at
`/api/openapi.json`, and a copy is checked in at [docs/openapi.json](docs/openapi.json) (regenerate
it with `pnpm openapi`). See [docs/api.md](docs/api.md) for authentication, errors, paging, the bulk
endpoints (`/api/workspaces/{workspace}/records`) and how to keep another system in sync. Contracts in
`packages/api-types` are the source of truth: give a new procedure a `description` when its route
does not say what it does.

### Agents (MCP)

Each workspace is an [MCP](https://modelcontextprotocol.io) server at
`/api/workspaces/{workspace}/mcp` (Streamable HTTP). Agents can read the model, search and read
records, and propose new values, which become change requests for a person to approve.

`search_records` takes `conditions`, the [record filters](docs/api.md#record-filters) of the API with codes in
place of ids. `describe_model` lists the codes, and which tests each attribute takes; `search_categories` finds
the codes of categories.

It takes an [API token](#authentication) only. Create one under Settings, for yourself or for a
service account, with "Propose changes only": the token can then write nothing directly, through MCP
or the REST API. A service account also keeps the agent apart from the person who approves. To add it
to Claude Code:

```bash
claude mcp add --transport http hyllahq http://localhost:3100/api/workspaces/default/mcp \
  --header "Authorization: Bearer hqt_…"
```

Proposals change values of existing records only. Clients that require OAuth cannot connect.

## Authentication

`AUTH_MODE` selects the provider: `local` (username and password, the default) or `oidc` (single
sign-on, see below). Providers implement `AuthProvider` and are registered in
`packages/server/src/auth/authProviderRegistry.ts`.
Sessions are JWTs in httpOnly cookies, with single-use refresh tokens.

With `AUTH_MODE=local`, administrators create, edit and deactivate users under Settings > Users,
and set their passwords. Everyone can change their own password from the user menu. Deactivating a
user or changing a password ends all of that user's sessions. Users cannot deactivate or demote
themselves. With any other provider these pages and endpoints are unavailable.

A new password needs at least 12 characters and a number or symbol, and must not contain a common
password or the person's own name, username or email name. Passwords set before these rules keep
working.

### Invitations and password reset

When the server can send email, anyone who manages members can invite people by email from
Settings > Members & roles, and the sign-in screen offers a password reset. Invites last 7 days and
reset links 30 minutes; each works once, and only its hash is stored. The job server sends the
email, so it must be running.

Email is off until `EMAIL_PROVIDER` is set. Set it, `EMAIL_FROM` and `PUBLIC_APP_URL` for both the
API server and the job server:

| Variable                                | Notes                                                           |
| --------------------------------------- | --------------------------------------------------------------- |
| `EMAIL_PROVIDER`                        | `smtp`, `resend`, or `log` (prints messages; not in production) |
| `EMAIL_FROM`                            | For example `HyllaHQ <hyllahq@example.com>`                     |
| `PUBLIC_APP_URL`                        | Where people open the web app; https in production              |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | Port 587 by default; `SMTP_SECURE=true` for implicit TLS (465)  |
| `SMTP_USER`, `SMTP_PASSWORD`            | Set both or neither                                             |
| `RESEND_API_KEY`                        | For `resend`                                                    |
| `EMAIL_RECIPIENT_DOMAIN_OVERRIDE`       | Test setups: send every message to this domain instead          |

In development, `EMAIL_PROVIDER=log` shows the links in the job server's output. To see real
messages, run `docker compose up -d mailpit`, use `EMAIL_PROVIDER=smtp`, `SMTP_HOST=localhost`
and `SMTP_PORT=1025`, and open http://localhost:8025.

### Notifications

On the Account page, users choose for each kind of event whether they are told in the app,
by email or both, per workspace. Email is offered when the server can send it (see above), and is on
by default for mentions, proposals to review, failed jobs and rejections from watched channels. This
applies to existing users as soon as `EMAIL_PROVIDER` is set. Each notification is one email, sent
by the job server; the API server needs the same email variables to offer the choice. Instead of
email as it happens, users can choose the daily digest for an event: one email per workspace with
what has come in, sent by the job server at 06:30 UTC. Plugins can add other channels, see
[plugins](docs/plugins.md#notification-channels).

### Single sign-on (OIDC)

With `AUTH_MODE=oidc` the sign-in screen sends people to an OpenID Connect provider, using the
authorization code flow with PKCE, state and nonce. Register a confidential client there with the
redirect URI `<PUBLIC_APP_URL>/api/auth/oidc/callback`.

| Variable             | Notes                                                                 |
| -------------------- | --------------------------------------------------------------------- |
| `OIDC_ISSUER`        | Issuer URL, where discovery starts; https in production               |
| `OIDC_CLIENT_ID`     | Required                                                              |
| `OIDC_CLIENT_SECRET` | Required; sent as `client_secret_basic`                               |
| `PUBLIC_APP_URL`     | Where people open the web app; https in production                    |
| `OIDC_SCOPES`        | `openid profile email` by default                                     |
| `OIDC_PROVIDER_NAME` | Names the button: "Sign in with …"                                    |
| `OIDC_TRUST_EMAIL`   | `true` treats emails as verified, for providers such as Entra ID that |
|                      | do not send `email_verified`; only if nobody can choose their address |

On first sign-in an identity is linked to the person who has the same verified email address.
Otherwise a user is created without access to any workspace; add them under Settings > Members.
An unverified address is neither linked nor stored. To get the first administrator, run
`pnpm --filter @hyllahq/server create-admin --email you@example.com …` before they sign in.

Signing out ends the HyllaHQ session, not the session at the provider. Claims and groups are not
mapped to roles. Users cannot be deactivated here: removing someone at the provider stops them
signing in, but their API tokens keep working.

For a local provider run `docker compose --profile sso up -d dex` and set
`AUTH_MODE=oidc`, `OIDC_ISSUER=http://localhost:5556/dex`, `OIDC_CLIENT_ID=hyllahq`,
`OIDC_CLIENT_SECRET=hyllahq-secret` and `PUBLIC_APP_URL=http://localhost:5180`; sign in as
`admin@example.com` with the password `password`.

Systems sign in with API tokens (`hqt_…`, sent as `Authorization: Bearer`). Users create their own
under Settings > API tokens. Workspace administrators create service accounts under Settings >
Service accounts and issue tokens for them. A service account is an `app_user` with
`kind = 'service'` that belongs to one workspace, holds roles there like any member, has no
password and is not listed with the platform users.

### Workspace access

Users are global; what they can do is decided per workspace. Platform administrators create
workspaces (`POST /api/workspaces`, or Create workspace in the workspace switcher); the creator
becomes its workspace admin. A workspace's id is permanent and is the first segment of every web URL
(`/default/catalog/…`), so ids such as `login` and `workspaces` are reserved (`RESERVED_WORKSPACE_IDS`
in `packages/api-types/src/workspacesContract.ts`). Under Settings > Members, workspace
administrators search for existing users, add them to the workspace and give each one or more
roles: the standard ones (`workspace_admin`, `editor`, `viewer`, fixed and seeded by migration 023)
or custom roles that admins define under Settings > Roles (`role` table, per workspace). A role is a set of capabilities (`workspace.view`, `data.view`, `data.edit`, `schema.edit`,
`members.manage`, `audit.view`, defined in `packages/api-types/src/permissions.ts`) and a user's
grants add up. A role about records can be given limited to some catalogs (`member_grant_catalog`):
the user then sees and edits only the records in them (404 for others, 403 for a visible record
they may not change), and adds new records only to those catalogs. It can likewise be limited to
locales (`member_grant_locale`, combined with catalogs using AND): the user then reads and edits only
values at those locales, plus locale-independent values for reading, and cannot change records as
such. And to attribute groups (`member_grant_attribute_group`, combined with the others using AND):
the user then reads and edits only the values of attributes in those groups (any one group of an
attribute is enough; an attribute in no group is read-only), and cannot change records as such.
`authorize(access, capability, { catalogs, locale, attributeGroups })` is the one check;
`localesOf` and `attributeGroupsOf` list what is reachable. Every contract procedure declares who may call it (`access` meta, see
`packages/api-types/src/accessMeta.ts`); `enforceAccess` applies it to every router and refuses
procedures that declare nothing. The server and the web run the same `authorize` function. A user
without a grant in a workspace cannot see it. Platform administrators (`is_admin`) have every capability everywhere and
are the only ones who create users and see the job server.

### Login protection

| Failed logins counted by | Limit            | Effect                                           |
| ------------------------ | ---------------- | ------------------------------------------------ |
| account and client IP    | 5                | locked 1 minute, doubling each time up to 1 hour |
| client IP                | 20 in 15 minutes | blocked 15 minutes                               |
| account                  | 50 in 15 minutes | blocked 1 minute                                 |

Blocked logins get status 429 with `Retry-After`. Counters start over after 24 hours without
attempts. IPv6 clients are counted per /64.

Behind a reverse proxy, list it in `TRUSTED_PROXIES` (IPs or CIDR ranges). Otherwise every user
appears to have the proxy's address and shares its limits.

Logins, failures, locks and refresh token reuse are stored in `auth_security_event` and deleted
after `SECURITY_EVENT_RETENTION_DAYS` (default 90) by a job, so only while a job server runs.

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

Long jobs work in chunks with `ctx.commitChunk`: the chunk's writes, its progress, its checkpoint
and its record errors are saved in one transaction, only while the run still holds its lease. A
retried or resumed run starts from `ctx.checkpoint`, so no chunk is applied twice.

Administrators can inspect `/api/jobs/servers`, `/api/jobs/schedules` and `/api/jobs/runs`, enable
or trigger schedules and cancel runs; a running run is asked to stop at its next heartbeat. Finished
runs are deleted after `JOB_RUN_RETENTION_DAYS` (default 30).

### Keeping delivery targets up to date

A delivery target that follows live data can be kept up to date by itself. That is a setting of the target, `live`, in
`/api/workspaces/{workspace}/channels/{channel}/deliveries`: which products (`selection`: a `record_filter`, a followed
`view_id`, or null for everything), how often (`recurrence`), and what becomes of those that no longer match
(`when_unmatched`). With `live: null` it is only delivered to by hand. It runs on a schedule named `live-delivery:<id>`
with the job type `live-delivery.run`. `enabled: false` pauses the target and its schedule.

The criteria only narrow what the channel publishes. They also apply when the target is delivered to by hand.
`…/deliveries/preview` counts what they match before they are saved. What came of each run is in the runs of the target:

| Situation                                              | Outcome                                           |
| ------------------------------------------------------ | ------------------------------------------------- |
| It would be sent something else than it holds          | Sent                                              |
| It holds the same already                              | Skipped, unless `run_unchanged`                   |
| The last delivery failed, or refused records at Google | Sent                                              |
| Nothing matches                                        | Skipped; the target keeps what it holds           |
| Some of what it holds no longer matches                | Taken off, unless `when_unmatched` is `keep`      |
| A delivery to it is already underway                   | Skipped; during a price and stock update it waits |
| The view is gone, or the criteria cannot be used       | Failed, with the reason; it keeps what it holds   |
| Its channel is paused                                  | Skipped; sent once when the channel is resumed    |
| The owner may no longer publish                        | The schedule is paused until someone resumes it   |

A Merchant Center target is also sent unchanged products when the oldest were last sent a week ago, as Google drops
products that are not refreshed. The owner and those who watch the channel are told on the first run and
when the outcome differs from the run before.

### Pausing a channel

`POST /api/workspaces/{workspace}/channels/{channel}/pause` has nothing sent to any target of the channel until
`…/resume`: no scheduled deliveries, price and stock updates, releases, rollbacks or removals of archived records. A
delivery that is running finishes. On resume live data is sent once, as it is then, and the releases that waited are
sent, oldest first. What others fetch, such as exports and product passports, is not affected.

### Recurring publications

A recurring definition (`/api/workspaces/{workspace}/recurring`) makes versions of a workspace publication on a
schedule named `recurring:<id>` with the job type `recurring.run`. A run is skipped when nothing matches, or when
nothing changed since the last version unless `run_unchanged`, and fails with a reason when the view is gone, too many
records match or the other workspace has disconnected.

The schedules of targets and recurring publications act as their owner: whoever saved them last, or resumed them after
the owner lost access. Setting them therefore needs a signed-in user, not an API token. Saving something else of a
target leaves its schedule and owner as they are. Times are stored
in UTC, so the local time moves by an hour when the clocks change.

### Quality and spell checking

Quality criteria are set per entity type (`/api/workspaces/{workspace}/entity-types/{id}/quality-criteria`).
A change that affects a record marks it, and the job server scores marked records shortly after. It
runs apart from the write, since the spell checker can be slow or down; when it is, the other
criteria are saved and the check is retried with a growing delay.

The spell checker is pluggable and chosen with `SPELLCHECK_PROVIDER`, read by the API and the job
server:

| Variable                  | Default | Notes                                                           |
| ------------------------- | ------- | --------------------------------------------------------------- |
| `SPELLCHECK_PROVIDER`     | `none`  | `none` (spelling is not checked), `languagetool`, or a plugin's |
| `LANGUAGETOOL_URL`        | none    | Required for `languagetool`, such as `http://localhost:8010`    |
| `LANGUAGETOOL_TIMEOUT_MS` | 10000   | How long one text may take                                      |

`docker compose --profile spellcheck up -d languagetool` starts a local
[LanguageTool](https://languagetool.org). Texts of records are sent to the configured server, so
run your own unless it may see them. A language the server does not know (such as Finnish) is
reported as not checked and does not count towards the score. Only the text of localizable
attributes is checked, in the language of each locale. After changing the provider, use "Check
everything again" on the Quality page.

A checker implements `SpellChecker` (`packages/server/src/spellcheck/spellChecker.ts`) and is added
to `spellCheckerRegistry.ts`, or by a plugin through `spellCheckers` in its `ServerPlugin`.

### Readiness of records

The record list, saved views and release criteria filter on whether a record is ready for a channel
and locale (`readiness`, `readiness_channel` and `readiness_locale` of the search). As with quality,
a change marks the records it concerns, and the job server evaluates them shortly after; until then
the last status holds, and without a job server it does not change. Changes to one record go before
those that concern the whole workspace. The daily `assets.notify-rights` job marks the records whose
assets or documents expired or came within the warning period. Releases and publications check each record again when they run, so
they never rely on the stored status.

The issues found are stored too (`readiness_issue`), for the validation report on the page of a
channel (`/channels/{channel}/issues`). A record's Readiness tab works them out as it is opened.

A new kind of write that affects readiness must call `markReadinessStale`
(`packages/server/src/domain/readiness/markStale.ts`), unless it is recorded in the history of the
record or rescores its completeness, which both do so already.

### Import and export

`/api/workspaces/{workspace}/transfers` imports and exports attribute values as CSV, as jobs of the
job server (`import.csv-values`, `export.csv-values`). The Jobs page in the web app follows them.

- Uploaded and exported files are stored in the database in 1 MiB parts. Uploads are limited to
  `IMPORT_MAX_FILE_BYTES` (default 50 MiB); files no job took are deleted after a day.
- An import matches rows to existing records by an external identifier and writes values with the
  source `import`, so values set by hand win. Empty cells and unchanged values are skipped. Rows for
  unknown records, values that are not valid and values the user may not change become record
  errors; the rest of the row still applies.
- `/api/workspaces/{workspace}/import-sources` saves the mapping of an upstream system (managing
  them needs `schema.edit`). An import with `source_id` uses it and writes values as
  `import:<code>`. Its columns can translate upstream codes to options (`value_map`), name
  references by an identifier system (`reference_system`), and create records for unknown
  identifiers (`create`). An empty cell removes the source's own value (`clear_empty`).
- BMEcat: `POST /api/workspaces/{workspace}/transfers/imports/bmecat` (multipart: `source_id`, `file`)
  imports a BMEcat 2005 catalog (`T_NEW_CATALOG` or `T_UPDATE_PRODUCTS`; articles marked `delete` are
  skipped) as an import of the source, one record per article. The source's columns name fields of an
  article: `supplier_aid`, `description_short`, `description_long`, `ean`, `manufacturer_name`,
  `manufacturer_type_descr`, `order_unit`, `price_amount`, `price_currency`, `keyword`, `image_url`,
  `document_url` and the like. An ETIM classification is added to the mapping by itself: `etim_category`
  places the record in its class of the ETIM tree and gives it the family of the class, and each feature
  (`EF000001`, with `:from` and `:to` for ranges) fills the attribute that activating the class made.
  Units are read as UN/ECE codes (MMT, KGM, CEL…). The response lists the features that have no attribute
  yet (`skipped_features`); activate their classes and import again.
- Delta sync: the hash of each applied row is kept per source and identifier
  (`import_fingerprint`), so a row unchanged since the last import is skipped and counted as
  `unchanged`; a changed mapping or `reapply: true` applies every row again. Rows with errors are
  not remembered, so they are tried again.
- Conflicts: an import that changes a value to something other than the value set by hand at the
  same place raises a conflict (`value_conflict`). `/api/workspaces/{workspace}/conflicts` lists
  them (filter by `job` for one import), and `POST …/conflicts/{id}/resolve` accepts the upstream
  value, rejects it (it stays rejected until upstream sends a different one) or dismisses it.
  Resolving needs `data.edit` on the value.
- A failed or cancelled run can be resumed and continues from its last checkpoint. Its record
  errors, error report and file are for the user who started it and workspace administrators.

| Variable                                          | Default                 |
| ------------------------------------------------- | ----------------------- |
| `JOB_SERVER_ID`, `JOB_SERVER_NAME`                | host name               |
| `JOB_SERVER_MAX_CONCURRENCY`                      | 2                       |
| `JOB_SERVER_POLL_INTERVAL_MS`                     | 1000                    |
| `JOB_SERVER_LEASE_DURATION_MS`                    | 30000                   |
| `JOB_SERVER_HEARTBEAT_INTERVAL_MS`                | 5000                    |
| `JOB_SERVER_PING_INTERVAL_MS`                     | 30000                   |
| `JOB_SERVER_JOB_TIMEOUT_MS`                       | 600000                  |
| `JOB_SERVER_SHUTDOWN_TIMEOUT_MS`                  | 30000                   |
| `WEBHOOK_POLL_INTERVAL_MS`                        | 2000                    |
| `WEBHOOK_TIMEOUT_MS`                              | 10000                   |
| `WEBHOOK_DISABLE_AFTER_HOURS`                     | 72                      |
| `WEBHOOK_DELIVERY_RETENTION_DAYS`                 | 30                      |
| `EXTERNAL_CONNECTOR_CPU_MS`                       | 5000                    |
| `EXTERNAL_CONNECTOR_WALL_CLOCK_MS`                | 60000                   |
| `EXTERNAL_CONNECTOR_MEMORY_MB`                    | 64                      |
| `EXTERNAL_CONNECTOR_MAX_FETCHES`                  | 20                      |
| `EXTERNAL_CONNECTOR_MAX_PAYLOAD_BYTES`            | 2000000                 |
| `EXTERNAL_CONNECTOR_WARM_EXECUTORS`               | 2                       |
| `EXTERNAL_CONNECTOR_MAX_CONCURRENT`               | 8                       |
| `EXTERNAL_CONNECTOR_MAX_CONCURRENT_PER_WORKSPACE` | 2                       |
| `EXTERNAL_CONNECTOR_QUEUE_TIMEOUT_MS`             | 30000                   |
| `EXTERNAL_CONNECTOR_MAX_RUNS_PER_MINUTE`          | 600                     |
| `EXTERNAL_CONNECTOR_MAX_BUSY_MS_PER_MINUTE`       | 120000                  |
| `EXTERNAL_RULE_CPU_MS`                            | 50                      |
| `EXTERNAL_RULE_WALL_CLOCK_MS`                     | 250                     |
| `EXTERNAL_CONNECTOR_ALLOW_PRIVATE_NETWORKS`       | true outside production |

### Change events and webhooks

Every write already opens a change set with a per-workspace `sequence`, under a lock held until
commit, and records what it changed (`entity_change` for records and values, `audit_event` for
configuration). The change feed is read from those tables, so it is never out of step with the data,
and the sequence is the position a consumer resumes from.

- `GET /api/workspaces/{workspace}/events?after=<position>&limit=<change sets>` returns events oldest
  first, with `position` (pass it as `after` next time), `head` and `has_more`. A page holds whole
  change sets. `GET …/events/head` gives the latest position, to start from now. Readers need
  `workspace.view`; record and value events also need `data.view` and are filtered like everything
  else (catalogs, locales, attribute groups). Member and role changes are not in the feed.
- Event types: `record.created`, `record.updated`, `record.deleted` (fields, catalogs, relations,
  categories, identifiers), `record.values_changed` (one per record and change set, each change with
  `attribute`, `locale`, `catalog`, `channel` and `value_source`) and `<kind>.<action>` for configuration, such
  as `attribute.updated` or `category.moved`, with the old and new definition. An event `id` is
  `<sequence>.<n>`.
- `/api/workspaces/{workspace}/webhooks` manages webhooks. A webhook belongs to the user who creates
  it, sees what they see (narrowed by its own catalogs, locales and attribute groups), and is paused
  when they lose access. Users manage their own; workspace administrators (`members.manage`) see all
  and can pause and delete them. API tokens cannot manage webhooks.
- The job server delivers: it leases due webhooks, posts the next change sets after each one's
  position as `{ type: 'events', webhook_id, workspace, delivery_id, position, events }`, and moves
  the position on a 2xx answer. Deliveries are at least once and in order; receivers dedupe by event
  `id`. A failure is retried after about 10 s, 1 min, 5 min, 30 min, then every 2 hours. After
  `WEBHOOK_DISABLE_AFTER_HOURS` of failures the webhook is `failing` and waits to be resumed; its
  position stays, so nothing is lost. `POST …/webhooks/{id}/position` delivers again from an earlier
  position or skips to `head`.
- Each delivery carries `X-HyllaHQ-Delivery` and `X-HyllaHQ-Signature: t=<unix seconds>,v1=<hex>`,
  the HMAC-SHA256 of `<t>.<body>` with the webhook's secret. Receivers should compare it in constant
  time and refuse old timestamps.
- URLs must use https in production and may not point at loopback, private or link-local addresses
  (checked again when connecting, and redirects are not followed) unless
  `WEBHOOK_ALLOW_PRIVATE_NETWORKS=true`, which is the default outside production. Attempts are kept
  for `WEBHOOK_DELIVERY_RETENTION_DAYS`.

### Audit log, security events and alerts

- `GET /api/workspaces/{workspace}/audit` lists changes and security events together, newest first
  (`audit.view`). A security event is shown in every workspace its user is a member of, or in the one
  it concerns, such as that of an API token. Events that concern no workspace, such as a failed
  sign-in for an unknown name, are only in the server log.
- A locked sign-in, a refresh token presented twice and an API token used from a new address also
  notify the workspace's administrators (`members.manage`), in the inbox and by email.
- The filtered log is downloaded as CSV or JSON lines: up to 5,000 entries at once from
  `…/audit/export`, above that by a job started with `POST …/audit/exports`.
- Changes are kept for good unless `AUDIT_RETENTION_DAYS` is set; the latest version of each
  definition is always kept. Security events are kept for `SECURITY_EVENT_RETENTION_DAYS`. The change
  feed reads the same data, so a consumer that resumes from before the cutoff misses older
  configuration events, and may see the creation of a record as an update.

## Deployment

The `Dockerfile` builds one image that serves the web app and the API on port 3100 and also runs the
job server. `docker-compose.deploy.yml` is a working example with an `app` and a `jobs` service:

```sh
cp .env.deploy.example .env.deploy   # set JWT_SECRET (openssl rand -hex 32)
docker compose -f docker-compose.deploy.yml --env-file .env.deploy up -d --build
docker compose -f docker-compose.deploy.yml --env-file .env.deploy run --rm \
  -e ADMIN_USERNAME=admin -e ADMIN_PASSWORD='<12+ characters, a number or symbol>' app \
  pnpm --filter @hyllahq/server create-admin
```

To keep the password out of the shell history, put `ADMIN_USERNAME` and `ADMIN_PASSWORD` in a file the
container's user can read, and mount it instead of passing `-e`:

```sh
docker compose -f docker-compose.deploy.yml --env-file .env.deploy run --rm \
  -v "$PWD/.env.bootstrap:/run/admin.env:ro" app \
  pnpm --filter @hyllahq/server create-admin --setup-file /run/admin.env
```

`create-admin` creates the first admin user and does nothing if a user already exists, so it is safe
to run in production (unlike `pnpm bootstrap`, which wipes the database and needs
`NODE_ENV=development`).

Configuration is read from environment variables:

| Variable                                              | Default                  | Notes                                                                 |
| ----------------------------------------------------- | ------------------------ | --------------------------------------------------------------------- |
| `JWT_SECRET`                                          | none                     | Required, at least 32 characters                                      |
| `PORT`                                                | 3100                     | Port inside the container                                             |
| `DB_DRIVER`                                           | `sqlite`                 | `sqlite` or `postgres`                                                |
| `SQLITE_PATH`                                         | `/data/hyllahq.db`       | In the image; mount a volume at `/data`                               |
| `DATABASE_URL`                                        | none                     | Required for `postgres`                                               |
| `STORAGE_DRIVER`                                      | `fs`                     | File storage: `fs`, `s3`, or `memory` outside production              |
| `STORAGE_FS_PATH`                                     | `/data/files`            | In the image; directory for stored files, on the `/data` volume       |
| `STORAGE_S3_*`                                        |                          | See [S3-compatible file storage](#s3-compatible-file-storage)         |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `PUBLIC_APP_URL`      | off                      | See [Invitations and password reset](#invitations-and-password-reset) |
| `JWT_ACCESS_TOKEN_EXPIRY`, `JWT_REFRESH_TOKEN_EXPIRY` | `1h`, `7d`               |                                                                       |
| `TRUSTED_PROXIES`                                     | none                     | Reverse proxies whose `X-Forwarded-For` is believed                   |
| `LOG_LEVEL`                                           | `info`                   | `debug`, `info`, `warn` or `error`                                    |
| `LOG_FORMAT`                                          | `json` in production     | `json` or `text`                                                      |
| `METRICS_TOKEN`                                       | none                     | Bearer token (16+ characters) that enables `/metrics`                 |
| `WEB_DIST_DIR`                                        | `/app/packages/web/dist` | Built web app served by the server; unset to serve only the API       |
| `JOB_SERVER_*`, `*_RETENTION_DAYS`                    |                          | See [Background jobs](#background-jobs)                               |
| `IMPORT_MAX_FILE_BYTES`                               | 52428800                 | Largest CSV file that can be uploaded for import                      |
| `ASSET_MAX_FILE_BYTES`                                | 209715200                | Largest file that can be uploaded to the asset library                |
| `ASSET_FETCH_ALLOW_PRIVATE_NETWORKS`                  | `false`                  | Lets imports fetch asset URLs from private addresses (job server)     |
| `ASSET_FETCH_TIMEOUT_MS`                              | 60000                    | Longest time to fetch one asset URL (job server)                      |
| `SPELLCHECK_PROVIDER`, `LANGUAGETOOL_*`               | `none`                   | See [Quality and spell checking](#quality-and-spell-checking)         |
| `WEBHOOK_ALLOW_PRIVATE_NETWORKS`                      | `false` in production    | Lets webhooks post to private addresses, such as an internal ERP      |
| `AI_*`, `OPENAI_*`, `OPENROUTER_*`                    | off                      | Models for AI suggestions, see [AI suggestions](docs/ai.md)           |
| `WEBHOOK_*`                                           |                          | See [Change events and webhooks](#change-events-and-webhooks)         |

Notes:

- The image sets `NODE_ENV=production`, so cookies are `Secure`: put a TLS-terminating reverse proxy
  in front and add it to `TRUSTED_PROXIES`. Over plain HTTP the browser will not keep the login.
- Migrations are applied automatically when the app or job server starts.
- With SQLite, keep the data on a volume and run the job server on the same host and volume. For
  several hosts use PostgreSQL (`--profile postgres` in the compose example).
- Stored files, such as the files of assets and their thumbnails, are kept in `STORAGE_FS_PATH`,
  which the app and job server must share, so with several hosts it has to be a shared volume, or
  use [S3-compatible storage](#s3-compatible-file-storage) instead.
- Observability:
  - Every response carries an `x-request-id` (a well-formed incoming one is kept). Logs are JSON
    lines in production, with the request id on every line written while handling a request,
    and one access log line per request.
  - `GET /healthz` is liveness and checks nothing else; the image uses it for its health check.
    `GET /readyz` is readiness: it returns 503 when the database does not answer or while the
    server shuts down. `GET /api/health` still answers `ok` while the server is running.
  - `GET /metrics` serves Prometheus metrics (request counts and durations, process gauges).
    It is on outside production, and in production only with `METRICS_ENABLED=true` or a
    `METRICS_TOKEN`. Keep it off the public internet.
- Back up the `/data` volume (SQLite) or the PostgreSQL database.

## Attributes

Attributes describe what can be recorded about a product. Each has a permanent `code` and `type`,
optional type-specific settings and any number of attribute groups. The types are text, rich text
(Markdown), number, measurement, select, multi-select, boolean, date, price and asset reference.

Measurements belong to a built-in unit family (length, area, volume, weight, temperature, power,
energy). `convertMeasurement` and `normalizeMeasurement` in `packages/api-types/src/measurementUnits.ts`
convert between units and to the base unit of the family. Values are checked by `parseAttributeValue`
in `packages/server/src/domain/attributes/attributeValues.ts`.

Attributes are archived rather than deleted, and select options are retired rather than removed, so
stored values stay valid. Everyone signed in can read attributes; administrators manage them under
`/api/workspaces/{workspace}/attributes` and `.../attribute-groups`, or in the web app. Plugins can
add attribute types, attributes, groups, entity types, rules, connectors and AI providers under a
namespaced code; workspaces can also upload sandboxed pull and push connectors, translation services and AI providers. See
[docs/plugins.md](docs/plugins.md). Until
workspaces can be managed there is one, `default`, shared by all users. See `docs/data-model.md` for
how products and their values will be stored.

`pnpm bootstrap` loads examples of every core attribute type, including prices, measurements,
nutrition tables, and references to other records and assets.

## Entity types and entities

An entity type (product, brand, ...) defines a kind of record. It has base groups that every one of
its families includes, and a default family that is created with it. An entity belongs to one type
and one family, and may have a parent of the same type for variants; its system fields (id, type,
family, parent, status, timestamps) are columns. Administrators manage types and families under
`/api/workspaces/{workspace}/entity-types` and `.../families`, or in the web app, and entities under
`.../entities`. Plugins add types with a namespaced code (`<plugin>.<code>`), which only the plugin can change; see
[docs/plugins.md](docs/plugins.md).

An entity type lists its identifier types: the external identifiers its records can have, each with a
code (the `system` of the identifiers), a label and a format (any text, digits only, or a GTIN).
Identifiers of any other type are refused, by hand, in the API and in imports, so a type without
identifier types takes none. They are managed under `.../entity-types/{id}/identifier-types`,
and one can be removed only while no record uses it. The demo products have
`erp`, `gtin` and `supplier`.

An entity type can also have a primary identifier, which people see instead of the id of a record in the
record list, on the record page and in quick search. It is an identifier type, or a text attribute that
refuses duplicates (`unique`), has no locales or channels and applies to the whole type. It is set with
`PUT .../entity-types/{id}/primary-identifier`. The demo products use `erp`.

The title of a record is its first text value, key attributes first. An entity type can name a title attribute,
whose value then comes before the others: a text attribute that applies to the whole type, with or without
locales and channels. It is set with `PUT .../entity-types/{id}/title-attribute`.

The order of `base_group_ids` is the order in which records of the type show the groups. The groups a family adds
come after them, in the order of its `group_ids`; `GET .../families/{id}/effective` lists them all in `group_ids`.
For the types of plugins, the plugin decides the order.

An entity type can hide attributes of its groups with `PUT .../entity-types/{id}/hidden-attributes`. Its records
do not have them, in any family; stored values are kept as dormant values and return when the attribute is shown
again. An attribute that is required, names or identifies the records, or is used in variant levels cannot be
hidden, and neither can those of the types of plugins. A single family hides attributes in the same way with
`PUT .../families/{id}/hidden-attributes`, of the base groups or its own. While it does, the type cannot
require the attribute, or be named or identified by it.

### Requirements, scope and dormant values

Requirements say which attributes are required per channel. `.../channels/{channel}/requirements` lists
them for one channel, with where each is set. They are set on an entity type or a
family (`.../requirements`), and a family's effective requirements are the union of both, so it can
tighten but not loosen. `.../families/{id}/effective` returns the attribute set and the effective
requirements. Attributes and groups have a scope (global, entity type, family or plugin): entity
type scope is enforced, family scope warns, and local items are hidden from lists unless
`include_local=true` is passed (search finds them) and can be promoted or demoted. Values can only
be written for attributes of the entity's family; after a family change, or when
an attribute is hidden, the others stay stored as dormant values. See `docs/data-model.md`.

### Variants

A family can have variant definitions: levels (model, colour, size, ...), the axes that tell siblings
apart, and the attributes owned by each level. A root names its definition, and each variant gives
the axis values of its level. Values are inherited down the tree and resolved on read; an attribute
can only be edited at the level that owns it, unless the attribute is overridable, when a variant can
set its own value. `inherited` and `overridden` in the value responses tell whether a value is set on
the entity or on an ancestor, or overrides one. Definitions are managed under
`.../families/{family}/variant-definitions`; changing the levels of a tree that exists goes through
`preview-migration` and `apply-migration`. A channel's `syndication_level` decides which level
`.../channels/{channel}/export` flattens to.

### Channel transformations

A channel's export is reshaped per channel, in this order: prices are limited to its currencies,
measurements are converted to the `unit` of their mapping (rounded to `decimals`), values are
replaced by the `value_map` of the mapping (select, multi-select, boolean and text), and attributes
are renamed to their `target_field`. `templates` then fill further fields from those values:

```
{brand} {name}[ - {color}]
```

`{code}` inserts an attribute by its code, `[ ]` is left out when a value inside it is missing, and
`\` escapes `{ } [ ] \`. A select inserts the option's label unless it is mapped. A field with
nothing to hold is left out. `locale_value_maps` and `locale_templates` override the defaults in a
locale and in the locales that fall back to it.

Templates can also read lists, here and in rules:

| Placeholder                         | Inserts                                                 |
| ----------------------------------- | ------------------------------------------------------- |
| `{materials[0]}`                    | One option of a multi-select, counted from 0            |
| `{features[0].name}`                | One cell of a table: the column `name` of the first row |
| `{join(materials, use_cases, " ")}` | All values, with the separator between them             |
| `{join(features[*].name, ", ")}`    | A whole column of a table                               |

A join leaves out empty values and repeats, ignoring case, and is only missing when nothing is left. An
option or row that is not there counts as a missing value. `\"` and `\\` escape in a separator. An optional
`limit`, such as `{ "max": 250, "unit": "bytes" }`, cuts the finished text after a whole word; `characters`
are counted as `max_length` of an attribute counts them, and `bytes` as UTF-8.

A delivery target can have an `output_template`, a list of columns for a CSV or JSON file without a
dedicated connector. Each has a `name` and a `source`: a `field` of the shaped export, `entity_id`,
`level` or a fixed `text`. In JSON, `price.current` makes a nested object. Rollback files keep their
own envelope, and only the fields and texts shape their `values`.

A delivery target follows either live data or releases (`follows`), so that a scheduled delivery never
replaces what a release sent. It is chosen when the target is made and cannot be changed; through the API it
is `live` unless `releases` is given. Only a target that follows live data can be kept up to date on a schedule. GDSN
targets always follow live data. To have an Amazon or Merchant Center target that follows live data follow releases,
disable or delete it and make a new one for the same account, so that two targets do not send the same products. Price and stock updates, and taking off archived records,
apply to both kinds.

A release goes to targets of one or more channels, and is frozen for all of them at the same moment, with one
sign-off. What the catalog or the conditions of a channel leave out is counted apart from what is blocked, as there is
nothing to mend. Targets that failed can be sent it again, and a new release can be made from an existing one. It
sends its products or takes them off its targets, and leaves the rest of what each target holds. It
sends everything in it, or only the products that changed in what the target receives; complete files (Google
Shopping, OpenAI and BMEcat) always hold everything. A target that holds nothing yet can be sent all the
channel publishes. When another release reaches a target first, a release that waits has to be checked and
confirmed again. The Releases page lists the releases of all channels; each shows what is held back and what changes
on every target, and a new one is previewed before it is made. Existing targets that have had both, or neither, are listed on the Channels page until
an administrator chooses. See [docs/data-model.md](docs/data-model.md#deliveries-and-releases-701).

### Price and stock updates

A JSON or CSV delivery target that uses `http`, `s3`, `sftp` or `local` can have a `fast_path`, so that volatile
values reach the channel without a full export:

```json
{ "fast_path": { "fields": ["price", "stock"], "key_fields": ["sku"] } }
```

`fields` and `key_fields` are fields of the shaped export; with an `output_template`, they must be in
it. Every 5 minutes the job server compares `fields` with what the target was last sent, and sends the
records that differ as `update-v1-<delivery id>.json`:

```json
{
  "version": 1,
  "delivery_id": "…",
  "operations": [
    {
      "operation": "update",
      "entity_id": "…",
      "values": { "sku": "A1", "price": null, "stock": 4 }
    }
  ]
}
```

In CSV the columns are `operation`, `entity_id` and the fields. A changed record always carries all of
the fields, `null` or empty when it has no value, so the same update can be applied twice.

- Updates start after the first full delivery or release to the target, and again after its
  destination, locale, format or layout changes.
- Only records the target holds are updated. New records come with the next full delivery, and archived
  ones are taken off by a delisting.
- Nothing is sent, and no delivery is recorded, when nothing changed. A failed update is sent again by
  the next run.
- A full delivery or release underway to the same target holds updates back until it is done, and the
  job server needs a free slot (`JOB_SERVER_MAX_CONCURRENCY`). Keep both in mind to stay within 15 minutes.
- A rollback leaves the fields of the fast path as the target holds them.

An Amazon target can have a `fast_path` too, with its `price_field`, its `stock_field` or both as
`fields` and no `key_fields`. It patches the listings instead of sending a file; see "Amazon listings".

### Channel signals

A channel or connector reports how records do with
`POST /api/workspaces/{workspace}/channels/{channel}/signals`, up to 1000 at a time. It needs the
capability to edit the schema.

```json
{
  "signals": [
    { "entity_id": "…", "locale": "sv-SE", "date": "2026-03-01", "kind": "rating", "value": 4.5 },
    {
      "identifier": { "system": "gtin", "id": "7350000000000" },
      "date": "2026-03-01",
      "kind": "listing_status",
      "value": "live"
    }
  ]
}
```

| Kind             | Value                                         |
| ---------------- | --------------------------------------------- |
| `listing_status` | `live`, `inactive`, `suppressed` or `missing` |
| `rating`         | 0 to 5                                        |
| `review_count`   | A whole number, 0 or more                     |
| `search_rank`    | A whole number, 1 or more                     |
| `return_rate`    | The share of sales returned, 0 to 1           |
| `content_score`  | 0 to 100                                      |

`locale` is the market; leave it out for the whole channel. There is one value per record, channel,
locale, kind and date, so sending a feed again replaces what it sent before. Signals that match no
record are listed under `unmatched` in the response and are not stored; an invalid value or an
unknown locale refuses the whole request. `GET /api/workspaces/{workspace}/entities/{id}/signals`
reads the history of a record.

Signals are deleted by a job when their date is more than `SIGNAL_RETENTION_DAYS` (default 730) old.

### Google Shopping feed

A delivery target of the format `google_xml` writes a Google Merchant Center product feed (RSS 2.0).

1. Name the values as Google's product data specification does (`title`, `description`, `link`,
   `availability`, `price`, `brand`, `gtin`, …), with the channel's attribute mappings and templates
   or with the target's `output_template`. Other names are left out. In a layout, dots nest
   (`shipping.country`, `shipping.price`). A value map turns your stock values into `in_stock`,
   `out_of_stock`, `preorder` or `backorder`, and a template such as
   `https://shop.example.com/p/{sku}` makes the `link`.
2. For images, turn on public image links in the channel's asset settings and add a rendition of at
   least 500 × 500 px in JPG, PNG or WebP; the first one is linked to. Set `PUBLIC_APP_URL` for the
   job server, to an address Google can reach. Anyone with a link can view the image.
3. Deliver by SFTP to the address Merchant Center gives you, or by any other method. The file is
   named `<channel>[-<locale>].xml` every time; register that name in Merchant Center.

`id` (the record id), `item_group_id` (the root of a variant) and the image links are filled in
unless you provide them. Records Google would refuse are held back and reported: missing required
values, too long texts, unknown `availability` or `condition`, or a price that is not one amount in
one currency. `brand`, `gtin` and `mpn` are not checked, as Google's demand for them depends on the
product.

Google replaces its products with those in the file, so the file is always complete. A release updates
its own products in it and leaves the others as they were released before; products come out when a
release takes them off, or when they are archived. Rolling a release back sends the
file again with what it held before, but with the price and availability it holds now. The image links
of a release keep working when the images are rendered again: the earlier files are kept while a target,
what it can be rolled back to or a waiting release links to them.

To push the products straight to Merchant Center instead of a file, use the method and format
`google_merchant`; see [Google Merchant API](docs/agent-feeds.md#google-merchant-api).

### Amazon listings

A delivery target with the method `amazon` and the format `amazon_listings` lists what a channel
exports on Amazon, through the Listings Items API of the Selling Partner API. It has not been run
against Amazon itself yet, only against a stand-in built from the API models Amazon publishes; see
"Checking the connector against Amazon" below.

1. Register an SP-API application with the Product Listing role, authorise it for your seller
   account, and note the client id, client secret and refresh token. `AI_ENCRYPTION_KEY` must be set
   to store them.
2. Under Categories, import the Amazon browse tree and map your categories to it, and link it to the
   channel in the `classification` role. For variations, set the channel's variant level so that it
   exports variants.
3. Add the target with the marketplace and seller id, and choose which export fields hold the SKU
   (the record id if none), price and stock. Save it, open it again, and search for product types.
   For each, choose the browse nodes that take it (none makes it the default), a variation theme, and
   how its attributes are filled. Nested attributes are written with dots (`item_dimensions.length`).
   Values are named and converted by the channel's mappings, so map yours to what Amazon accepts.
4. For images, turn on public image links as for the Google Shopping feed, and set `PUBLIC_APP_URL`.

Each delivery validates the listings against the product type schema (fetched from Amazon and kept
for a day), sends those that are new or changed, and patches price and stock when only they changed.
A family with a variation theme
is listed as a parent, without price or stock, and its variants. Archived records are deleted from
Amazon; a record that only leaves the channel's catalog is not.

To keep price and stock current, turn on [price and stock updates](#price-and-stock-updates) and run
the full delivery less often, such as once a day. Every 5 minutes the products that changed are looked
at, and the chosen price and stock of their listings are patched, up to 500 listings at a time; the next
run goes on with the rest. New listings, other changes, and a price or stock that was removed wait for
the full delivery, as does a listing whose content Amazon refused.

Every 15 minutes Amazon is asked about up to 200 listings per target, those not asked about for
longest first. Errors become rejections of the channel on the attribute they concern, warnings show
with the record's Amazon status, and each answer is stored as a `listing_status` signal. Errors
are also in the report of the delivery that sent the listing last.

A target can follow releases. The pre-check holds back what Amazon's schemas do not take, and a SKU that
the target already lists another record by. Amazon is asked for a schema that is a day old, and the old one is used
when it does not answer. The release freezes the variants and the product above them, and what it froze is
sent. A listing that Amazon has keeps the price and stock that updates have sent, if they are turned on;
a new one starts with those of the release. What Amazon refuses or finds later is listed on the release. Rollback
is not available for Amazon targets.

Requests are limited to 5 a second, and a job to `JOB_SERVER_JOB_TIMEOUT_MS` (10 minutes, about
3,000 listings). A larger first delivery continues where it stopped when it is retried or run again.

#### Checking the connector against Amazon

Two commands compare the connector with Amazon itself. Neither changes a listing.

- `pnpm amazon:verify sandbox` makes every request the connector can make to Amazon's static sandbox,
  and tells which answers were not as expected. Register a sandbox application in the Solution
  Provider Portal, create a token for it, and set `AMAZON_SANDBOX_CLIENT_ID`,
  `AMAZON_SANDBOX_CLIENT_SECRET` and `AMAZON_SANDBOX_REFRESH_TOKEN` in `packages/server/.env`. The
  sandbox gives set answers, so this checks signing in and the shapes, not the content of listings.
- `pnpm amazon:verify preview --target <id>` builds the listings of an Amazon target as a delivery
  does, and has Amazon validate them with the seller's credential in validation preview mode. It
  prints what the connector holds back and what Amazon says about the rest. `--sku` picks one
  listing and `--limit` how many (20). A variant may be refused only because its parent is not on
  Amazon yet. Patches, deletions and what becomes of an accepted listing are not covered.

`--record <dir>` stores Amazon's answers as JSON. They can hold seller data, so choose a directory
outside the repository.

### AI shopping agent feeds

A delivery target of the format `openai_jsonl` writes an OpenAI product feed, and the Google Shopping
feed takes the attributes of the Universal Commerce Protocol. See [docs/agent-feeds.md](docs/agent-feeds.md)
for the protocol versions, the fields and how to send the files.

### BMEcat catalogs

A delivery target of the format `bmecat_xml` writes a BMEcat 2005 catalog (`T_NEW_CATALOG`), one
`ARTICLE` per exported record, and always writes the complete catalog like the other feeds.
Name the fields of the layout as BMEcat does: `supplier_aid` (up to 32 characters),
`description_short` (up to 80), `description_long`, `ean`, `manufacturer_name`, `order_unit` (a UN/ECE
unit code such as `C62` or `MTR`), `price_amount` and `price_currency` (or `price` as an amount and a
currency), `keyword` and the others in `BMECAT_FEED_ATTRIBUTES`. Records that lack `supplier_aid`,
`description_short`, `order_unit` or a price, or break a limit, are held back and reported. Public image
links become `MIME_INFO`.

The ETIM classification comes by itself: link an ETIM tree to the channel in the `classification` role,
and each record is written with its class (`REFERENCE_FEATURE_GROUP_ID`) and the features of its
`etim_ef…` attributes (units as UN/ECE codes, value codes as `EV…`), whatever the layout holds. A record with
features but no class is held back.

### GDSN data pools

A delivery target of the format `gdsn_xml` sends product data to trading partners through a GDSN data
pool, as GS1 XML 3.1. It needs the GLN of the information provider and of the data pool and the target
market (a three digit ISO 3166 code); optionally recipient GLNs, further locales and a packaging
hierarchy.

1. Name the values as GDSN does: `gtin`, `brand_name`, `functional_name` and `description_short` (up
   to 35 characters), `description`, `trade_item_unit_descriptor` (`BASE_UNIT_OR_EACH`, `CASE`,
   `PALLET`…), `is_consumer_unit` and the other unit flags, `net_content`, `gross_weight`,
   `net_weight`, `height`, `width`, `depth` (measurements), `country_of_origin` (three digit code) and
   `effective_date`. The GPC brick is that of a GPC tree the channel has in the `classification` role,
   or a `gpc_brick` value.
2. For cases and pallets, choose a relation type that goes from a package to what it holds and has a
   whole number field with the count. A package with a missing or invalid child is held back.
3. Each delivery sends a `catalogueItemNotification` with the hierarchies that hold a new, changed or
   rejected item (`ADD` until the pool has accepted it, then `CHANGE_BY_REFRESH`), and with recipients
   a `catalogueItemPublication`. Archiving a record sends it with a discontinued date. The file method
   gives both messages in a ZIP.
4. Upload the answers (GS1 response or catalogue item confirmation) on the target, or with `POST
   /channels/{channel}/deliveries/{id}/responses`. An SFTP target can instead name a response
   directory, which the job server reads every 15 minutes, moving files to `processed/` or `failed/`.
   Rejected items show on the record's Readiness tab.

Releases and rollback are not supported for GDSN targets, and AS2 is not. Data pools differ in what
they require beyond the standard, and the messages have not been certified with any.

### Imported taxonomies

Under Categories, "Import" adds a channel's own category structure as a read-only tree:

- **Google**: fetched from
  [taxonomy-with-ids.en-US.txt](https://www.google.com/basepages/producttype/taxonomy-with-ids.en-US.txt),
  or uploaded in that format.
- **Amazon**: upload a browse tree report (XML), requested in Seller Central or through the Selling
  Partner API (`GET_XML_BROWSE_TREE_DATA`). Large reports may exceed `IMPORT_MAX_FILE_BYTES`; ask
  for the report of one branch, or raise the limit.

- **GS1 GPC**: upload a GPC release (XML, or a ZIP holding it). Segments, families, classes and bricks
  become the categories; brick attributes are not imported.
- **ETIM**: upload an ETIM release in the IXF format (XML, or a ZIP holding it) and pick the language
  of the labels. Groups and classes become the categories; the features, values and units of each class
  are stored for classifying products.
  Classify a record in a class and choose "Use ETIM features" on its Classification tab (or call
  `POST /entities/{id}/etim`): the class is activated (`POST /etim/trees/{tree}/classes/{class}/activate`),
  creating an attribute per feature (`etim_ef…`), a group and a family `etim_ec…`, and the record gets the family.

The import runs in the job server. Link the tree to a channel in the `classification` role to have
its exports and deliveries carry the category, map your own categories to it from their pages, and
import again when the channel publishes a new version.

The job server checks Google's file for a new version every day at 05:30 UTC, when a workspace holds the
Google taxonomy. Users who can edit the schema, and administrators, get one notification per version, with
a link to the tree to import it into. To switch the check off, clear Enabled for `check-google-taxonomy`
on the Jobs page under Settings.

The files do not say which categories were split or merged, so an update shows those as likely. If the
channel tells, upload a change list on the update's page: CSV or XLSX (its first sheet) with the columns
`old_id` and `new_id`. Several new ids go on separate rows, or in one cell separated by `|`, `;` or `,`.

```csv
old_id,new_id
1001,2001|2002
1002,2003
1003,2003
```

### Record detail

Opening a record in the catalog shows its values by attribute group, for a chosen locale and
channel. Each attribute is saved on its own through `values.set` (or `values.remove` when emptied).
Attributes that are not localizable or scopable are stored under `*`. A rejected value is shown on
the attribute it concerns.

A record in a variant tree also has a Variants tab: the tree, and a matrix of the combinations of
the first two levels' axes (when both are a single select) where a missing combination is created
with one click. `entities.tree` returns the whole tree with the axis values of each variant. On a
variant, the editor holds the attributes set at its own level and the overridable ones from above;
an overridable attribute offers an Override action, and an overridden one is marked and has Remove
override. The other values that flow down are listed in an "Inherited from above" table with the
level they come from and a link to edit them there. Attributes owned by a level below are not shown.
A variant's Inheritance tab shows its attributes by the level that defines them, with a column per
level from the root down saying whether the value is set, inherited, overridden, missing or not
allowed there. Selecting a row explains the value, and an override can be reset, which is saved with
the other changes of the record. An override that is meant can be marked as reviewed, which is saved
at once with who did it and when. Reviewed overrides are left out of the overrides filter and of the
counts on the Variants tab unless Show reviewed is on, and the mark goes when the override or the
value it replaces changes.
A variant is
moved to another parent at the same level from the more-actions menu. A new record can name a
variant definition, which is how a tree starts.

Every record has a Classification tab with its categories (grouped by tree, assigned and removed
through `classification`), its relations (grouped by type and direction, added by choosing the
relation type, the type of the other record and the record itself, which is searched with
`entities.search`) and its external identifiers. An identifier is edited by replacing it, because an
identifier is unique within its system across all records.

Users with `data.edit` can also set the status (draft, active or archived) and change the family
of a record from its header, and delete it. Changing the family keeps values outside the new family
as dormant values; it is not possible for a variant tree. `entities.delete` removes the record with
its values, identifiers, category links and relations, keeps its change history, and is refused with
409 while the record has variants.

### Asset thumbnails

The job server generates WebP thumbnails for newly uploaded or replaced MP4 videos (a frame) and
PDF documents (the first page). Image thumbnails are made during upload. The Docker image includes
FFmpeg, Poppler and fallback fonts. For a job server running directly on the host, install
`ffmpeg` and `poppler-utils` on Debian or Ubuntu, or `ffmpeg` and `poppler` with Homebrew on macOS.
Both executables must be on the job server's PATH. If a renderer is missing or cannot read the
file, the asset remains available and shows its kind icon. Existing video and PDF assets get
previews when their files are replaced.

### S3-compatible file storage

`STORAGE_DRIVER=s3` keeps files in an S3-compatible bucket (AWS S3, Cloudflare R2 or another S3-compatible provider), so the
app and job servers can run on several hosts without a shared volume. The bucket must exist.
Objects are stored as `<prefix>/<workspace>/<scope>/<name>`.

| Variable                                                   | Default                 | Notes                                                                                        |
| ---------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------- |
| `STORAGE_S3_BUCKET`                                        | none                    | Required                                                                                     |
| `STORAGE_S3_REGION`                                        | `us-east-1`             | Use `auto` for R2                                                                            |
| `STORAGE_S3_ENDPOINT`                                      | none                    | Set for R2 and other providers; leave unset for AWS S3                                       |
| `STORAGE_S3_KEY_PREFIX`                                    | none                    | Lets several installations share a bucket                                                    |
| `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY` | none                    | Both or neither; without them the AWS default credential chain (such as an IAM role) is used |
| `STORAGE_S3_FORCE_PATH_STYLE`                              | `true` with an endpoint | Path-style addressing, needed by many providers                                              |
| `STORAGE_S3_PRESIGN_DOWNLOADS`                             | `false`                 | Redirect downloads to pre-signed URLs instead of streaming them                              |
| `STORAGE_S3_PRESIGN_TTL`                                   | `5m`                    | How long a pre-signed URL is valid                                                           |

With pre-signed downloads the browser fetches asset and locale files straight from the bucket
(thumbnails are still served by the app), so the endpoint must be reachable from users' browsers
and, for a self-hosted server, published or proxied. Access is still checked by the app before it hands out a URL.

The compose example does not bundle an S3 server; point it at your provider:

```sh
# in .env.deploy
STORAGE_DRIVER=s3
STORAGE_S3_BUCKET=hyllahq
STORAGE_S3_ACCESS_KEY_ID=<access key>
STORAGE_S3_SECRET_ACCESS_KEY=<secret key>
STORAGE_S3_REGION=<region>
# STORAGE_S3_ENDPOINT=<provider endpoint>   # not for AWS S3
```

For development, `docker compose up -d s3mock` starts [S3Mock](https://github.com/adobe/S3Mock) on port 9090
with the buckets `hyllahq` and `hyllahq-test`; it has no console and accepts any credentials.

## Development

```bash
pnpm lint           # Biome and TypeScript
pnpm format
pnpm test               # unit tests
pnpm test:db            # tests that set up a database (*.db.test.ts)
pnpm test:all           # both
pnpm test:db-contract   # set TEST_DATABASE_URL to also cover PostgreSQL
pnpm load-test      # performance with a large catalog, see docs/performance.md
pnpm build
```

Performance targets, the load test and current results are in [docs/performance.md](docs/performance.md).

### PostgreSQL tests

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

## License

ISC, see [LICENSE](LICENSE).
