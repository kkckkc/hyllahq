import { SandboxError } from './protocol';

/** Interactive runs (a rule in a write, a suggestion in the editor) go before background jobs. */
export type SandboxLane = 'interactive' | 'background';

export type SchedulerLimits = {
  /** Executors running at once in this process */
  maxConcurrent: number;
  /** Executors running at once for one workspace */
  maxConcurrentPerWorkspace: number;
  /** Runs started by one workspace in a minute */
  maxRunsPerMinute: number;
  /** Time executors of one workspace may be busy in a minute */
  maxBusyMsPerMinute: number;
};

export type SlotRequest = {
  workspaceId: string;
  lane: SandboxLane;
  /** How long to wait for a free slot; 0 fails at once, as a rule in a write must */
  maxQueueMs: number;
  signal?: AbortSignal | undefined;
};

const WINDOW_MS = 60_000;
const LANES: SandboxLane[] = ['interactive', 'background'];

type Waiter = {
  request: SlotRequest;
  start: () => void;
  fail: (error: Error) => void;
  timer: NodeJS.Timeout;
  onAbort: () => void;
};

type Tenant = {
  running: number;
  /** When the runs of the last minute started, oldest first */
  starts: number[];
  /** Busy time of the runs that ended in the last minute */
  ended: { at: number; ms: number }[];
  /** When each running slot started */
  active: Set<{ since: number }>;
  waiting: Record<SandboxLane, Waiter[]>;
};

/**
 * Decides which sandbox runs may start: a cap on the executors running at once, a cap for each
 * workspace so that one cannot starve the others, and a quota of runs and busy time per minute.
 * Waiting runs are served in turn between workspaces. The state is in memory: the API server and
 * the job server each apply the limits to their own executors.
 */
export const createSandboxScheduler = (now: () => number = Date.now) => {
  const tenants = new Map<string, Tenant>();
  let running = 0;
  /** The workspace served last, so that the next one gets the next free slot */
  let lastServed: string | null = null;

  const tenantOf = (workspaceId: string): Tenant => {
    let tenant = tenants.get(workspaceId);
    if (!tenant) {
      tenant = {
        running: 0,
        starts: [],
        ended: [],
        active: new Set(),
        waiting: { interactive: [], background: [] }
      };
      tenants.set(workspaceId, tenant);
    }
    return tenant;
  };

  const prune = (tenant: Tenant) => {
    const from = now() - WINDOW_MS;
    while (tenant.starts.length > 0 && tenant.starts[0]! <= from) tenant.starts.shift();
    while (tenant.ended.length > 0 && tenant.ended[0]!.at <= from) tenant.ended.shift();
  };

  const forget = (workspaceId: string, tenant: Tenant) => {
    prune(tenant);
    const idle =
      tenant.running === 0 &&
      tenant.starts.length === 0 &&
      tenant.ended.length === 0 &&
      LANES.every(lane => tenant.waiting[lane].length === 0);
    if (idle) tenants.delete(workspaceId);
  };

  const busyMs = (tenant: Tenant) =>
    tenant.ended.reduce((sum, entry) => sum + entry.ms, 0) +
    [...tenant.active].reduce((sum, slot) => sum + (now() - slot.since), 0);

  /** Why the workspace may not start a run now, whatever the free slots; null when it may. */
  const overQuota = (tenant: Tenant, limits: SchedulerLimits): string | null => {
    prune(tenant);
    if (tenant.starts.length >= limits.maxRunsPerMinute) {
      return `The workspace started more than ${limits.maxRunsPerMinute} sandbox runs in a minute`;
    }
    if (busyMs(tenant) >= limits.maxBusyMsPerMinute) {
      return `The workspace used more than ${limits.maxBusyMsPerMinute} ms of sandbox time in a minute`;
    }
    return null;
  };

  const hasRoom = (tenant: Tenant, limits: SchedulerLimits) =>
    running < limits.maxConcurrent && tenant.running < limits.maxConcurrentPerWorkspace;

  const begin = (tenant: Tenant): (() => void) => {
    const slot = { since: now() };
    tenant.running++;
    running++;
    tenant.starts.push(slot.since);
    tenant.active.add(slot);
    return () => {
      if (!tenant.active.delete(slot)) return;
      tenant.running--;
      running--;
      tenant.ended.push({ at: now(), ms: now() - slot.since });
    };
  };

  let currentLimits: SchedulerLimits | null = null;

  /** Starts waiting runs while there is room: interactive first, workspaces in turn. */
  const dispatch = () => {
    const limits = currentLimits;
    if (!limits) return;
    for (const lane of LANES) {
      let progressed = true;
      while (progressed && running < limits.maxConcurrent) {
        progressed = false;
        const ids = [...tenants.keys()];
        const from = lastServed === null ? 0 : (ids.indexOf(lastServed) + 1) % (ids.length || 1);
        for (let step = 0; step < ids.length; step++) {
          const id = ids[(from + step) % ids.length]!;
          const tenant = tenants.get(id)!;
          const waiter = tenant.waiting[lane][0];
          if (!waiter || !hasRoom(tenant, limits)) continue;
          tenant.waiting[lane].shift();
          clearTimeout(waiter.timer);
          waiter.request.signal?.removeEventListener('abort', waiter.onAbort);
          const reason = overQuota(tenant, limits);
          if (reason === null) {
            lastServed = id;
            waiter.start();
          } else {
            waiter.fail(new SandboxError('busy', reason));
          }
          progressed = true;
          break;
        }
      }
    }
  };

  /**
   * Waits for a slot and returns the function that gives it back; call it when the run ends,
   * however it ends. Fails with a `busy` error when the quota is used up or no slot is free in time.
   */
  const acquire = (request: SlotRequest, limits: SchedulerLimits): Promise<() => void> => {
    currentLimits = limits;
    const tenant = tenantOf(request.workspaceId);
    const reason = overQuota(tenant, limits);
    if (reason !== null) {
      forget(request.workspaceId, tenant);
      return Promise.reject(new SandboxError('busy', reason));
    }
    if (request.signal?.aborted) {
      forget(request.workspaceId, tenant);
      return Promise.reject(request.signal.reason ?? new Error('The run was aborted'));
    }
    if (hasRoom(tenant, limits)) {
      const end = begin(tenant);
      return Promise.resolve(() => {
        end();
        dispatch();
        forget(request.workspaceId, tenant);
      });
    }
    if (request.maxQueueMs <= 0) {
      forget(request.workspaceId, tenant);
      return Promise.reject(new SandboxError('busy', 'No sandbox executor is free'));
    }
    return new Promise((resolve, reject) => {
      const leave = () => {
        const queue = tenant.waiting[request.lane];
        const index = queue.indexOf(waiter);
        if (index >= 0) queue.splice(index, 1);
        clearTimeout(waiter.timer);
        request.signal?.removeEventListener('abort', waiter.onAbort);
        forget(request.workspaceId, tenant);
      };
      const waiter: Waiter = {
        request,
        start: () => {
          const end = begin(tenant);
          resolve(() => {
            end();
            dispatch();
            forget(request.workspaceId, tenant);
          });
        },
        fail: reject,
        timer: setTimeout(() => {
          leave();
          reject(
            new SandboxError('busy', `No sandbox executor was free within ${request.maxQueueMs} ms`)
          );
        }, request.maxQueueMs),
        onAbort: () => {
          leave();
          reject(request.signal?.reason ?? new Error('The run was aborted'));
        }
      };
      request.signal?.addEventListener('abort', waiter.onAbort);
      tenant.waiting[request.lane].push(waiter);
    });
  };

  return {
    acquire,
    /** Executors running now; for tests and diagnostics */
    get running() {
      return running;
    }
  };
};

export const sandboxScheduler = createSandboxScheduler();
