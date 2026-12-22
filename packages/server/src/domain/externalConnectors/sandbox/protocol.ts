/** The messages between the host and the executor process that runs a guest in QuickJS. */

/** The functions a bundle can define. */
export type SandboxEntry =
  | 'pull'
  | 'push'
  | 'translate'
  | 'suggest'
  | 'classify'
  | 'tag'
  | 'describe'
  | 'derive'
  | 'notify'
  | 'spellcheck'
  | 'search'
  | 'get'
  | 'read'
  | 'preview';

export type SandboxLimits = {
  /** CPU time of the guest; time waiting for requests is not counted. */
  cpuMs: number;
  memoryBytes: number;
  /** Requests the guest may make. */
  maxFetches: number;
  /** Bytes of the input, one request body, one response body and the returned result. */
  maxPayloadBytes: number;
};

/** What the guest asks the host to request. */
export type GuestFetchRequest = {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
};

export type GuestFetchResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

export type HostToExecutor =
  | {
      type: 'run';
      source: string;
      /** The function of the bundle to call. */
      entry: SandboxEntry;
      /** Given to the entry as JSON: the only input of the guest. */
      input: unknown;
      limits: SandboxLimits;
    }
  | { type: 'fetched'; id: number; response: GuestFetchResponse }
  | { type: 'fetch_failed'; id: number; message: string; refused: boolean };

export type ExecutorFailureKind =
  /** A limit was exceeded: CPU, memory, requests or payload size */
  | 'limit'
  /** The guest threw, or returned something that is not JSON */
  | 'guest'
  /** The host refused a request of the guest */
  | 'host_refused';

export type ExecutorToHost =
  | { type: 'fetch'; id: number; request: GuestFetchRequest }
  | { type: 'emit'; chunk: string }
  | { type: 'result'; page: unknown; logs: string[] }
  | { type: 'failure'; kind: ExecutorFailureKind; message: string; logs: string[] };

/**
 * A failure of a run in the sandbox; limits and guest errors are not retried. `busy` means the run
 * never started because the sandbox or the workspace's share of it was full.
 */
export class SandboxError extends Error {
  constructor(
    readonly kind: ExecutorFailureKind | 'timeout' | 'crashed' | 'busy',
    message: string,
    readonly logs: string[] = []
  ) {
    super(message);
  }

  /** Whether running the same bundle again with the same input can succeed. */
  get retryable() {
    return this.kind === 'crashed' || this.kind === 'busy';
  }
}

/** The host refused a request of the guest; the message is shown to the administrator. */
export class HostFetchRefused extends Error {}

/** A request the host made for the guest failed in the network; it can be tried again. */
export class HostFetchFailed extends Error {}
