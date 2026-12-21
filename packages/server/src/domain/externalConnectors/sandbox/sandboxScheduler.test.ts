import { describe, expect, it } from 'vitest';
import { SandboxError } from './protocol';
import { createSandboxScheduler, type SchedulerLimits } from './sandboxScheduler';

const limits: SchedulerLimits = {
  maxConcurrent: 3,
  maxConcurrentPerWorkspace: 2,
  maxRunsPerMinute: 100,
  maxBusyMsPerMinute: 1_000_000
};

const request = (workspaceId: string, rest = {}) => ({
  workspaceId,
  lane: 'background' as const,
  maxQueueMs: 1_000,
  ...rest
});

const settled = async (promise: Promise<unknown>) => {
  let state = 'pending';
  promise.then(
    () => (state = 'started'),
    () => (state = 'failed')
  );
  await Promise.resolve();
  await Promise.resolve();
  return state;
};

describe('sandbox scheduler', () => {
  it('limits the executors of one workspace and starts a waiting run when one ends', async () => {
    const scheduler = createSandboxScheduler();
    const a = await scheduler.acquire(request('w1'), limits);
    await scheduler.acquire(request('w1'), limits);
    const third = scheduler.acquire(request('w1'), limits);
    expect(await settled(third)).toBe('pending');
    // Another workspace is not held back by it
    await scheduler.acquire(request('w2'), limits);
    expect(scheduler.running).toBe(3);
    a();
    expect(await settled(third)).toBe('started');
  });

  it('limits all executors and serves the workspaces in turn', async () => {
    const scheduler = createSandboxScheduler();
    const order: string[] = [];
    const held = [
      await scheduler.acquire(request('w1'), limits),
      await scheduler.acquire(request('w1'), limits),
      await scheduler.acquire(request('w2'), limits)
    ];
    const wait = (id: string) =>
      scheduler.acquire(request(id), limits).then(release => {
        order.push(id);
        return release;
      });
    const waiting = [wait('w1'), wait('w1'), wait('w2'), wait('w3')];
    held[0]!();
    held[2]!();
    await new Promise(resolve => setTimeout(resolve, 5));
    // The slots go to the workspaces that wait in turn rather than to the first in line
    expect(order).toHaveLength(2);
    expect(new Set(order).size).toBe(2);
    held[1]!();
    expect(waiting).toHaveLength(4);
  });

  it('starts interactive runs before background ones', async () => {
    const scheduler = createSandboxScheduler();
    const one = await scheduler.acquire(request('w1'), { ...limits, maxConcurrent: 1 });
    const order: string[] = [];
    const only = { ...limits, maxConcurrent: 1 };
    const background = scheduler.acquire(request('w2'), only).then(release => {
      order.push('background');
      return release;
    });
    const interactive = scheduler
      .acquire(request('w3', { lane: 'interactive' }), only)
      .then(release => {
        order.push('interactive');
        return release;
      });
    one();
    (await interactive)();
    (await background)();
    expect(order).toEqual(['interactive', 'background']);
  });

  it('fails at once when a run may not wait', async () => {
    const scheduler = createSandboxScheduler();
    const only = { ...limits, maxConcurrentPerWorkspace: 1 };
    await scheduler.acquire(request('w1'), only);
    await expect(scheduler.acquire(request('w1', { maxQueueMs: 0 }), only)).rejects.toMatchObject({
      kind: 'busy',
      retryable: true
    });
  });

  it('gives up waiting after the queue time and when aborted', async () => {
    const scheduler = createSandboxScheduler();
    const only = { ...limits, maxConcurrentPerWorkspace: 1 };
    const release = await scheduler.acquire(request('w1'), only);
    await expect(scheduler.acquire(request('w1', { maxQueueMs: 10 }), only)).rejects.toBeInstanceOf(
      SandboxError
    );
    const controller = new AbortController();
    const aborted = scheduler.acquire(request('w1', { signal: controller.signal }), only);
    controller.abort(new Error('stop'));
    await expect(aborted).rejects.toThrow('stop');
    // The abandoned runs took no slot
    release();
    expect(scheduler.running).toBe(0);
    await scheduler.acquire(request('w1'), only);
  });

  it('counts runs and busy time per minute', async () => {
    let time = 0;
    const scheduler = createSandboxScheduler(() => time);
    const quota = { ...limits, maxRunsPerMinute: 2, maxBusyMsPerMinute: 5_000 };
    (await scheduler.acquire(request('w1'), quota))();
    (await scheduler.acquire(request('w1'), quota))();
    await expect(scheduler.acquire(request('w1'), quota)).rejects.toMatchObject({ kind: 'busy' });
    // Another workspace has its own quota
    (await scheduler.acquire(request('w2'), quota))();
    time = 61_000;
    const long = await scheduler.acquire(request('w1'), quota);
    time = 67_000;
    // A run that is still going counts as busy
    await expect(scheduler.acquire(request('w1'), quota)).rejects.toMatchObject({ kind: 'busy' });
    long();
    await expect(scheduler.acquire(request('w1'), quota)).rejects.toMatchObject({ kind: 'busy' });
    time = 130_000;
    await scheduler.acquire(request('w1'), quota);
  });

  it('gives a slot back once, however often it is released', async () => {
    const scheduler = createSandboxScheduler();
    const release = await scheduler.acquire(request('w1'), limits);
    release();
    release();
    expect(scheduler.running).toBe(0);
  });
});
