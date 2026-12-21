import { type ChildProcess, fork } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { ExternalConnectorConfig } from '../../../config';
import { hostFetch, type HostFetchPolicy } from './hostFetch';
import { sandboxScheduler, type SandboxLane } from './sandboxScheduler';
import {
  type ExecutorToHost,
  type GuestFetchRequest,
  type GuestFetchResponse,
  HostFetchFailed,
  HostFetchRefused,
  type SandboxEntry,
  SandboxError,
  type SandboxLimits
} from './protocol';

export type SandboxRun = {
  /** The JavaScript of the bundle; it defines the entry. */
  source: string;
  /** The function of the bundle to call; `pull` when left out. */
  entry?: SandboxEntry;
  /** The only input of the guest: the cursor or records, and the settings of the installation. */
  input: unknown;
  /** Whose run it is: each workspace has its own share of the executors */
  workspaceId: string;
  /** `background` when left out; interactive runs are started first */
  lane?: SandboxLane;
  /** How long to wait for a free executor; the configured queue time when left out, 0 fails at once */
  maxQueueMs?: number;
  approvedHosts: readonly string[];
  credential: string | null;
  signal?: AbortSignal;
  /** Tighter budgets than the configured ones, as for a rule in a write; `maxFetches: 0` gives no requests. */
  budget?: { cpuMs?: number; wallClockMs?: number; maxFetches?: number };
  /** Receives the text the guest streams with `host.emit` */
  onEmit?: (chunk: string) => void;
  /** Replaces the requests the host makes; for tests. */
  fetch?: (request: GuestFetchRequest, policy: HostFetchPolicy) => Promise<GuestFetchResponse>;
};

const executorPath = fileURLToPath(new URL('./executorMain.ts', import.meta.url));
const tsxLoader = import.meta.resolve('tsx');

/** How long an executor waits for a run before it is ended. */
const WARM_IDLE_MS = 10 * 60_000;

const spawnExecutor = (config: ExternalConnectorConfig): ChildProcess =>
  fork(executorPath, [], {
    execArgv: [
      '--import',
      tsxLoader,
      `--max-old-space-size=${Math.ceil(config.memoryBytes / 1024 / 1024) + 128}`
    ],
    env: {},
    cwd: tmpdir(),
    serialization: 'json',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });

type Warm = { child: ChildProcess; expires: NodeJS.Timeout };
const warm: Warm[] = [];

/** Starts an executor that waits for a run. It never outlives its idle time or the process. */
const startWarm = (config: ExternalConnectorConfig) => {
  const child = spawnExecutor(config);
  child.on('error', () => {});
  child.unref();
  child.channel?.unref();
  const entry: Warm = {
    child,
    expires: setTimeout(() => {
      forget(entry);
      child.kill('SIGKILL');
    }, WARM_IDLE_MS)
  };
  entry.expires.unref();
  child.once('exit', () => forget(entry));
  warm.push(entry);
};

const forget = (entry: Warm) => {
  clearTimeout(entry.expires);
  const index = warm.indexOf(entry);
  if (index >= 0) warm.splice(index, 1);
};

/**
 * An executor of the pool, or a new one. Every executor takes one run and ends, so a guest and its
 * input never reach another run; the pool only saves the start of the process. It is filled again
 * after each use, up to `warmExecutors`.
 */
const takeExecutor = (config: ExternalConnectorConfig): ChildProcess => {
  const entry = warm.shift();
  if (entry) {
    clearTimeout(entry.expires);
    entry.child.removeAllListeners('exit');
    entry.child.ref();
    entry.child.channel?.ref();
  }
  if (config.warmExecutors > 0) {
    setImmediate(() => {
      while (warm.length < config.warmExecutors) startWarm(config);
    });
  }
  return entry?.child ?? spawnExecutor(config);
};

/** Ends the executors waiting in the pool. */
export const stopWarmExecutors = () => {
  for (const entry of warm.splice(0)) {
    clearTimeout(entry.expires);
    entry.child.kill('SIGKILL');
  }
};

/**
 * Runs one invocation of a bundle in an executor process and returns the JSON the guest returned,
 * which the caller must validate. The process has an empty environment and is killed when the
 * wall-clock time is up or the run is aborted.
 */
export const runInSandbox = async (
  run: SandboxRun,
  config: ExternalConnectorConfig
): Promise<{ page: unknown; logs: string[] }> => {
  const wallClockMs = run.budget?.wallClockMs ?? config.wallClockMs;
  const limits: SandboxLimits = {
    cpuMs: run.budget?.cpuMs ?? config.cpuMs,
    memoryBytes: config.memoryBytes,
    maxFetches: run.budget?.maxFetches ?? config.maxFetches,
    maxPayloadBytes: config.maxPayloadBytes
  };
  const release = await sandboxScheduler.acquire(
    {
      workspaceId: run.workspaceId,
      lane: run.lane ?? 'background',
      maxQueueMs: run.maxQueueMs ?? config.queueTimeoutMs,
      signal: run.signal
    },
    config
  );
  let child: ChildProcess;
  try {
    child = takeExecutor(config);
  } catch (error) {
    release();
    throw error;
  }
  const fetchPolicy = (): HostFetchPolicy => ({
    approvedHosts: run.approvedHosts,
    credential: run.credential,
    allowPrivateNetworks: config.allowPrivateNetworks,
    timeoutMs: Math.min(wallClockMs, 30_000),
    maxResponseBytes: config.maxPayloadBytes,
    maxRequestBytes: config.maxPayloadBytes,
    ...(run.signal ? { signal: run.signal } : {})
  });

  return new Promise((resolve, reject) => {
    let done = false;
    let networkFailed = false;
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      run.signal?.removeEventListener('abort', onAbort);
      child.kill('SIGKILL');
      release();
      settle();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new SandboxError('timeout', `The connector ran longer than ${wallClockMs} ms`))
        ),
      wallClockMs
    );
    const onAbort = () =>
      finish(() => reject(run.signal?.reason ?? new Error('The run was aborted')));
    run.signal?.addEventListener('abort', onAbort);

    child.on('message', (message: ExecutorToHost) => {
      if (done) return;
      if (message.type === 'result') {
        finish(() => resolve({ page: message.page, logs: message.logs }));
      } else if (message.type === 'emit') {
        run.onEmit?.(message.chunk);
      } else if (message.type === 'failure') {
        // A guest that gave up after the network failed may succeed when run again
        const kind = message.kind === 'guest' && networkFailed ? 'crashed' : message.kind;
        finish(() => reject(new SandboxError(kind, message.message, message.logs)));
      } else {
        answer(child, message.id, message.request);
      }
    });
    child.on('error', error =>
      finish(() => reject(new SandboxError('crashed', `The executor failed: ${error.message}`)))
    );
    child.on('exit', code =>
      finish(() =>
        reject(
          new SandboxError(
            // An executor that ran out of memory is a limit, not a fault to retry
            code === 134 || code === 137 ? 'limit' : 'crashed',
            `The executor ended with code ${code}`
          )
        )
      )
    );

    const answer = (executor: ChildProcess, id: number, request: GuestFetchRequest) => {
      (run.fetch ?? hostFetch)(request, fetchPolicy()).then(
        response => {
          if (!done) executor.send({ type: 'fetched', id, response });
        },
        error => {
          if (done) return;
          if (error instanceof HostFetchFailed) networkFailed = true;
          const refused = error instanceof HostFetchRefused;
          executor.send({
            type: 'fetch_failed',
            id,
            message: error instanceof Error ? error.message : String(error),
            refused
          });
        }
      );
    };

    child.send({
      type: 'run',
      source: run.source,
      entry: run.entry ?? 'pull',
      input: run.input,
      limits
    });
  });
};
