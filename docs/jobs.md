# Background jobs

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

A handler that has more to do than fits in `JOB_SERVER_JOB_TIMEOUT_MS` can save what it has done and throw a
`ContinueJobError`. The run is queued again at once, and it does not count as an attempt. Throw it only when something
was done, or the job never ends.

Administrators can inspect `/api/jobs/servers`, `/api/jobs/schedules` and `/api/jobs/runs`, enable
or trigger schedules and cancel runs; a running run is asked to stop at its next heartbeat. Finished
runs are deleted after `JOB_RUN_RETENTION_DAYS` (default 30).

## Worker configuration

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

## Quality and spell checking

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

## Readiness of records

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

## Jobs by feature

- [Scheduled deliveries and publications](channels.md#keeping-delivery-targets-up-to-date)
- [Import and export](transfers.md)
- [Change events and webhooks](api.md#change-events-and-webhooks)
- [Audit log, security events and alerts](authentication.md#audit-log-security-events-and-alerts)
