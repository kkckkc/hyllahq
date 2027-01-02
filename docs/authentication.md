# Authentication and access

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

## Invitations and password reset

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

## Notifications

On the Account page, users choose for each kind of event whether they are told in the app,
by email or both, per workspace. Email is offered when the server can send it (see above), and is on
by default for mentions, proposals to review, failed jobs and rejections from watched channels. This
applies to existing users as soon as `EMAIL_PROVIDER` is set. Each notification is one email, sent
by the job server; the API server needs the same email variables to offer the choice. Instead of
email as it happens, users can choose the daily digest for an event: one email per workspace with
what has come in, sent by the job server at 06:30 UTC. Plugins can add other channels, see
[plugins](plugins.md#notification-channels).

## Single sign-on (OIDC)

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

## API tokens

Systems sign in with API tokens (`hqt_…`, sent as `Authorization: Bearer`). Users create their own
under Settings > My API tokens. Workspace administrators create service accounts under Settings >
Service accounts and issue tokens for them. A service account is an `app_user` with
`kind = 'service'` that belongs to one workspace, holds roles there like any member, has no
password and is not listed with the platform users.

## Workspace access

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

## Login protection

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

## Audit log, security events and alerts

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
