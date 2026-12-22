# Sandbox isolation

How sandboxed bundles (see [plugins](plugins.md#external-sandboxed-connectors)) are isolated, and what was
considered to isolate them further.

## Today

- A guest runs in QuickJS (WebAssembly) with no ambient APIs: no file system, network, clock (rules) or modules. Its only
  way out is `host.fetch`, which the host answers after checking the destination.
- QuickJS runs in an **executor process** of its own with an empty environment, a temporary directory as working
  directory and no database connection. The process is killed when the wall-clock time is up.
- An executor takes **one** run and is then ended. Warm executors (`EXTERNAL_CONNECTOR_WARM_EXECUTORS`) only save the
  start of the process; QuickJS contexts are deliberately not reused, because a guest's globals, timers and input would
  reach the next run, and rules must give the same answer for the same input.
- Files of a DAM do not pass through a guest: it returns a download descriptor, and the **host process** (not the
  executor) requests the URL with the same checks as `host.fetch` (approved hosts, no private networks, no redirects,
  credential set by the host) and streams it with a size cap (`ASSET_MAX_FILE_BYTES`) and a ten minute limit. These
  downloads are not counted by the scheduler, so they are bounded only by the user requests and jobs that start them.
- A scheduler limits executors per process and per workspace, and counts runs and busy time per minute.

## Options considered

| Option                                                 | Verdict                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node permission model (`--permission`) on the executor | **Tried and not adopted.** The executor runs TypeScript through `tsx`, which needs worker threads (`--allow-worker`, which Node warns "could invalidate the permission model") and reads from many folders. It becomes useful once the executor is built to plain JavaScript; then `--permission` with read access to its own folder only denies writes, child processes, workers and addons. |
| A container (or gVisor/Firecracker) per run            | Strongest isolation, but a start of hundreds of milliseconds or more and an orchestrator to run; only worth it for bundles from strangers on shared hosting.                                                                                                                                                                                                                                  |
| A separate executor service                            | Lets the sandbox scale on its own and sit on a network without the database or secrets. `runInSandbox` is the only place that talks to executors (`env.run` in tests), so a service can replace it without touching callers; it would take over the scheduler's limits.                                                                                                                       |

## Recommendation

Keep the process-per-run executor. Build the executor to JavaScript and add `--permission` when that is done. Move to a
separate executor service when the server runs on several nodes, or when bundles are accepted from people the
administrator does not know.
