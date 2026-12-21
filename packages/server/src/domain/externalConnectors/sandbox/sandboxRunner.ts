import { type ChildProcess, fork } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { ExternalConnectorConfig } from '../../../config';
import { hostFetch, type HostFetchPolicy } from './hostFetch';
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
  approvedHosts: readonly string[];
  credential: string | null;
  signal?: AbortSignal;
  /** Replaces the requests the host makes; for tests. */
  fetch?: (request: GuestFetchRequest, policy: HostFetchPolicy) => Promise<GuestFetchResponse>;
};

const executorPath = fileURLToPath(new URL('./executorMain.ts', import.meta.url));
const tsxLoader = import.meta.resolve('tsx');

/**
 * Runs one invocation of a bundle in an executor process and returns the JSON the guest returned,
 * which the caller must validate. The process has an empty environment and is killed when the
 * wall-clock time is up or the run is aborted.
 */
export const runInSandbox = async (
  run: SandboxRun,
  config: ExternalConnectorConfig
): Promise<{ page: unknown; logs: string[] }> => {
  const limits: SandboxLimits = {
    cpuMs: config.cpuMs,
    memoryBytes: config.memoryBytes,
    maxFetches: config.maxFetches,
    maxPayloadBytes: config.maxPayloadBytes
  };
  const child = fork(executorPath, [], {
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
  const fetchPolicy = (): HostFetchPolicy => ({
    approvedHosts: run.approvedHosts,
    credential: run.credential,
    allowPrivateNetworks: config.allowPrivateNetworks,
    timeoutMs: Math.min(config.wallClockMs, 30_000),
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
      settle();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(
            new SandboxError('timeout', `The connector ran longer than ${config.wallClockMs} ms`)
          )
        ),
      config.wallClockMs
    );
    const onAbort = () =>
      finish(() => reject(run.signal?.reason ?? new Error('The run was aborted')));
    run.signal?.addEventListener('abort', onAbort);

    child.on('message', (message: ExecutorToHost) => {
      if (done) return;
      if (message.type === 'result') {
        finish(() => resolve({ page: message.page, logs: message.logs }));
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
