/**
 * The executor: a process of its own that runs one invocation of a bundle in QuickJS. It has no
 * database, no credentials and no environment; the guest can only call `host.fetch`, which the
 * parent process answers after checking the destination. Started by `sandboxRunner`.
 */
import { getQuickJS, type QuickJSContext, type QuickJSHandle } from 'quickjs-emscripten';
import type {
  ExecutorFailureKind,
  ExecutorToHost,
  GuestFetchRequest,
  GuestFetchResponse,
  HostToExecutor,
  SandboxEntry,
  SandboxLimits
} from './protocol';

const send = (message: ExecutorToHost) => process.send?.(message);

// An executor that waits for a run ends with its parent; start the WebAssembly module meanwhile
process.on('disconnect', () => process.exit(0));
void getQuickJS();

class Failure extends Error {
  constructor(
    readonly kind: ExecutorFailureKind,
    message: string
  ) {
    super(message);
  }
}

type Pending = {
  resolve: (response: GuestFetchResponse) => void;
  reject: (error: Error) => void;
};

const pending = new Map<number, Pending>();
let afterReply: () => void = () => {};

process.on('message', (message: HostToExecutor) => {
  if (message.type === 'run') {
    run(message.source, message.entry, message.input, message.limits).catch(error =>
      send({ type: 'failure', kind: 'guest', message: String(error), logs: [] })
    );
    return;
  }
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id);
  if (message.type === 'fetched') entry.resolve(message.response);
  else {
    entry.reject(
      message.refused ? new Failure('host_refused', message.message) : new Error(message.message)
    );
  }
});

// The guest sees `host.fetch(request)` returning a promise of the response, as JSON objects
const prelude = `
globalThis.host = Object.freeze({
  fetch: request => __fetch(JSON.stringify(request)).then(JSON.parse),
  emit: text => __emit(String(text))
});
globalThis.console = Object.freeze({
  log: (...args) => __log(args.map(String).join(' '))
});
`;

// A rule is a pure function of its input: no clock and no randomness, so the same input gives the
// same answer
const deterministicPrelude = `
{
  const fixed = 0;
  const RealDate = Date;
  const FrozenDate = class extends RealDate {
    constructor(...args) { super(...(args.length === 0 ? [fixed] : args)); }
    static now() { return fixed; }
  };
  globalThis.Date = FrozenDate;
  Math.random = () => { throw new Error('Math.random is not available to a rule'); };
}
`;

const run = async (source: string, entry: SandboxEntry, input: unknown, limits: SandboxLimits) => {
  const quickJs = await getQuickJS();
  const runtime = quickJs.newRuntime();
  const logs: string[] = [];
  let failure: Failure | null = null;
  let used = 0;
  let sliceStart = Date.now();
  let interrupted = false;
  let fetches = 0;
  let nextId = 0;

  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(512 * 1024);
  runtime.setInterruptHandler(() => {
    interrupted = used + (Date.now() - sliceStart) > limits.cpuMs;
    return interrupted;
  });
  const context = runtime.newContext();

  /** Runs guest code, counting its time as CPU time. */
  const timed = <T>(work: () => T): T => {
    sliceStart = Date.now();
    try {
      return work();
    } finally {
      used += Date.now() - sliceStart;
    }
  };

  const fail = (error: unknown): Failure => {
    if (error instanceof Failure) return error;
    const message = error instanceof Error ? error.message : String(error);
    if (interrupted) {
      return new Failure('limit', `The connector used more than ${limits.cpuMs} ms of CPU time`);
    }
    if (/out of memory/i.test(message)) {
      return new Failure('limit', `The connector used more than ${limits.memoryBytes} bytes`);
    }
    return new Failure('guest', message);
  };

  try {
    let wake: () => void = () => {};
    const aborted = new Promise<never>((_, reject) => {
      wake = () => reject(failure);
    });
    aborted.catch(() => {});
    const fetchFn = context.newFunction('__fetch', (requestHandle: QuickJSHandle) => {
      const deferred = context.newPromise();
      const settle = async () => {
        if (++fetches > limits.maxFetches) {
          throw new Failure('limit', `The connector made more than ${limits.maxFetches} requests`);
        }
        const text = context.getString(requestHandle);
        if (text.length > limits.maxPayloadBytes) {
          throw new Failure('limit', 'A request of the connector is too large');
        }
        const request = JSON.parse(text) as GuestFetchRequest;
        const id = nextId++;
        const response = await new Promise<GuestFetchResponse>((resolve, reject) => {
          pending.set(id, { resolve, reject });
          send({ type: 'fetch', id, request });
        });
        if (response.body.length > limits.maxPayloadBytes) {
          throw new Failure('limit', 'A response to the connector is too large');
        }
        return JSON.stringify(response);
      };
      settle().then(
        json => {
          if (!deferred.alive) return;
          const value = context.newString(json);
          deferred.resolve(value);
          value.dispose();
          afterReply();
        },
        error => {
          // A refusal or a limit ends the run, also when the guest catches the rejection
          if (error instanceof Failure) {
            failure ??= error;
            wake();
          }
          if (!deferred.alive) return;
          const value = context.newString(error instanceof Error ? error.message : String(error));
          deferred.reject(value);
          value.dispose();
          afterReply();
        }
      );
      return deferred.handle;
    });
    context.setProp(context.global, '__fetch', fetchFn);
    fetchFn.dispose();

    let emitted = 0;
    const emitFn = context.newFunction('__emit', (text: QuickJSHandle) => {
      const chunk = context.getString(text);
      emitted += chunk.length;
      if (emitted > limits.maxPayloadBytes) {
        failure ??= new Failure('limit', 'The connector streamed more than it may');
        wake();
        return;
      }
      send({ type: 'emit', chunk });
    });
    context.setProp(context.global, '__emit', emitFn);
    emitFn.dispose();

    const logFn = context.newFunction('__log', (text: QuickJSHandle) => {
      if (logs.length < 100) logs.push(context.getString(text).slice(0, 1_000));
    });
    context.setProp(context.global, '__log', logFn);
    logFn.dispose();

    const evaluate = (code: string, name: string): QuickJSHandle =>
      unwrap(
        context,
        timed(() => context.evalCode(code, name))
      );

    evaluate(prelude, 'prelude').dispose();
    if (entry === 'derive') evaluate(deterministicPrelude, 'deterministic').dispose();
    evaluate(source, 'bundle').dispose();

    const inputJson = JSON.stringify(input);
    if (inputJson.length > limits.maxPayloadBytes) {
      throw new Failure('limit', 'The input of the connector is too large');
    }
    const inputHandle = context.newString(inputJson);
    context.setProp(context.global, '__input', inputHandle);
    inputHandle.dispose();

    const resultHandle = evaluate(
      `(async () => {
        const entry = globalThis[${JSON.stringify(entry)}];
        if (typeof entry !== 'function') throw new Error('The bundle does not define ${entry}');
        return JSON.stringify(await entry(JSON.parse(__input)));
      })()`,
      'invocation'
    );

    const settled = context.resolvePromise(resultHandle);
    resultHandle.dispose();
    const drain = () => {
      try {
        timed(() => runtime.executePendingJobs());
      } catch (error) {
        failure ??= fail(error);
      }
      if (failure) wake();
    };
    afterReply = drain;
    drain();

    const result = await Promise.race([settled, aborted]);
    if (failure) throw failure;
    const value = unwrap(context, result);
    const json = context.getString(value);
    value.dispose();
    if (json.length > limits.maxPayloadBytes) {
      throw new Failure('limit', 'The result of the connector is too large');
    }
    send({ type: 'result', page: JSON.parse(json), logs });
  } catch (error) {
    const failure = fail(error);
    send({ type: 'failure', kind: failure.kind, message: failure.message, logs });
  } finally {
    context.dispose();
    runtime.dispose();
    // The host ends the process; do not wait for anything left in the event loop
    setImmediate(() => process.exit(0));
  }
};

const unwrap = (
  context: QuickJSContext,
  result: ReturnType<QuickJSContext['evalCode']>
): QuickJSHandle => {
  if (result.error) {
    const dumped = context.dump(result.error) as { name?: string; message?: string } | string;
    result.error.dispose();
    throw new Error(typeof dumped === 'string' ? dumped : (dumped.message ?? 'The bundle failed'));
  }
  return result.value;
};
