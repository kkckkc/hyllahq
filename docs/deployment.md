# Deployment

## Run with Docker Compose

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

## Configuration

Set these environment variables for the app and job server as applicable.

| Variable                                              | Default                  | Notes                                                                                  |
| ----------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------- |
| `JWT_SECRET`                                          | none                     | Required, at least 32 characters                                                       |
| `PORT`                                                | 3100                     | Port inside the container                                                              |
| `DB_DRIVER`                                           | `sqlite`                 | `sqlite` or `postgres`                                                                 |
| `SQLITE_PATH`                                         | `/data/hyllahq.db`       | In the image; mount a volume at `/data`                                                |
| `DATABASE_URL`                                        | none                     | Required for `postgres`                                                                |
| `STORAGE_DRIVER`                                      | `fs`                     | File storage: `fs`, `s3`, or `memory` outside production                               |
| `STORAGE_FS_PATH`                                     | `/data/files`            | In the image; directory for stored files, on the `/data` volume                        |
| `STORAGE_S3_*`                                        |                          | See [S3-compatible file storage](#s3-compatible-file-storage)                          |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `PUBLIC_APP_URL`      | off                      | See [Invitations and password reset](authentication.md#invitations-and-password-reset) |
| `JWT_ACCESS_TOKEN_EXPIRY`, `JWT_REFRESH_TOKEN_EXPIRY` | `1h`, `7d`               |                                                                                        |
| `TRUSTED_PROXIES`                                     | none                     | Reverse proxies whose `X-Forwarded-For` is believed                                    |
| `LOG_LEVEL`                                           | `info`                   | `debug`, `info`, `warn` or `error`                                                     |
| `LOG_FORMAT`                                          | `json` in production     | `json` or `text`                                                                       |
| `METRICS_TOKEN`                                       | none                     | Bearer token (16+ characters) that enables `/metrics`                                  |
| `WEB_DIST_DIR`                                        | `/app/packages/web/dist` | Built web app served by the server; unset to serve only the API                        |
| `JOB_SERVER_*`, `*_RETENTION_DAYS`                    |                          | See [Background jobs](jobs.md)                                                         |
| `IMPORT_MAX_FILE_BYTES`                               | 52428800                 | Largest CSV file that can be uploaded for import                                       |
| `ASSET_MAX_FILE_BYTES`                                | 209715200                | Largest file that can be uploaded to the asset library                                 |
| `ASSET_FETCH_ALLOW_PRIVATE_NETWORKS`                  | `false`                  | Lets imports fetch asset URLs from private addresses (job server)                      |
| `ASSET_FETCH_TIMEOUT_MS`                              | 60000                    | Longest time to fetch one asset URL (job server)                                       |
| `SPELLCHECK_PROVIDER`, `LANGUAGETOOL_*`               | `none`                   | See [Quality and spell checking](jobs.md#quality-and-spell-checking)                   |
| `WEBHOOK_ALLOW_PRIVATE_NETWORKS`                      | `false` in production    | Lets webhooks post to private addresses, such as an internal ERP                       |
| `AI_*`, `OPENAI_*`, `OPENROUTER_*`                    | off                      | Models for AI suggestions, see [AI suggestions](ai.md)                                 |
| `WEBHOOK_*`                                           |                          | See [Change events and webhooks](api.md#change-events-and-webhooks)                    |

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

## Asset thumbnails

The job server generates WebP thumbnails for newly uploaded or replaced MP4 videos (a frame) and
PDF documents (the first page). Image thumbnails are made during upload. The Docker image includes
FFmpeg, Poppler and fallback fonts. For a job server running directly on the host, install
`ffmpeg` and `poppler-utils` on Debian or Ubuntu, or `ffmpeg` and `poppler` with Homebrew on macOS.
Both executables must be on the job server's PATH. If a renderer is missing or cannot read the
file, the asset remains available and shows its kind icon. Existing video and PDF assets get
previews when their files are replaced.

## S3-compatible file storage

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
