import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExternalConnectorConfig } from '../../../config';
import { type HostFetchPolicy, hostFetch } from './hostFetch';
import { HostFetchRefused, SandboxError } from './protocol';
import { runInSandbox, type SandboxRun, stopWarmExecutors } from './sandboxRunner';

const config: ExternalConnectorConfig = {
  allowPrivateNetworks: true,
  cpuMs: 500,
  wallClockMs: 10_000,
  memoryBytes: 16 * 1024 * 1024,
  maxFetches: 3,
  maxPayloadBytes: 10_000,
  warmExecutors: 0,
  maxConcurrent: 8,
  maxConcurrentPerWorkspace: 8,
  queueTimeoutMs: 5_000,
  maxRunsPerMinute: 1_000,
  maxBusyMsPerMinute: 1_000_000,
  rule: { cpuMs: 50, wallClockMs: 250 }
};

const run = (source: string, rest: Partial<SandboxRun> = {}, limits = config) =>
  runInSandbox(
    {
      source,
      workspaceId: 'w1',
      input: { cursor: null, config: {} },
      approvedHosts: ['api.example.com'],
      credential: null,
      ...rest
    },
    limits
  );

describe('runInSandbox rules', () => {
  const derive = (body: string, rest: Partial<SandboxRun> = {}) =>
    run(`globalThis.derive = async input => { ${body} };`, {
      entry: 'derive',
      input: { rule: 'r', values: { a: 2 }, config: {} },
      budget: { cpuMs: 200, wallClockMs: 2_000, maxFetches: 0 },
      ...rest
    });

  it('derives a value from the values given', async () => {
    const result = await derive('return { value: input.values.a * 2 };');
    expect(result.page).toEqual({ value: 4 });
  });

  it('gives the same answer for the same input: no clock and no randomness', async () => {
    const result = await derive('return { value: [Date.now(), new Date().getTime()] };');
    expect(result.page).toEqual({ value: [0, 0] });
    await expect(derive('return { value: Math.random() };')).rejects.toBeInstanceOf(SandboxError);
  });

  it('allows no requests', async () => {
    await expect(
      derive("await host.fetch({ url: 'https://api.example.com/x' }); return { value: 1 };")
    ).rejects.toMatchObject({ kind: 'limit' });
  });

  it('stops a rule that uses more CPU than its budget', async () => {
    await expect(
      derive('for (;;) {}', { budget: { cpuMs: 30, wallClockMs: 2_000, maxFetches: 0 } })
    ).rejects.toMatchObject({ kind: 'limit' });
  });

  it('ends a rule that runs longer than its wall-clock budget', async () => {
    await expect(
      derive('await new Promise(() => {});', {
        budget: { cpuMs: 200, wallClockMs: 100, maxFetches: 0 }
      })
    ).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('runInSandbox notify', () => {
  it('calls notify with the message, including its idempotency key', async () => {
    const result = await run(
      'globalThis.notify = async ({ channel, message }) => ({ delivered: true, channel, key: message.idempotency_key });',
      {
        entry: 'notify',
        input: { channel: 'team', message: { idempotency_key: 'n1:sandbox.chat.team' }, config: {} }
      }
    );
    expect(result.page).toEqual({ delivered: true, channel: 'team', key: 'n1:sandbox.chat.team' });
  });

  it('fails permanently when notify throws', async () => {
    const error = await run('globalThis.notify = async () => { throw new Error("down"); };', {
      entry: 'notify',
      input: {}
    }).catch(e => e);
    expect(error).toBeInstanceOf(SandboxError);
    expect(error.retryable).toBe(false);
  });
});

describe('runInSandbox spellcheck', () => {
  it('calls spellcheck with the text and locale', async () => {
    const result = await run(
      "globalThis.spellcheck = async ({ text, locale }) => ({ status: 'checked', issues: [{ offset: 0, length: text.length, suggestions: [locale] }] });",
      { entry: 'spellcheck', input: { text: 'teh', locale: 'en', config: {} } }
    );
    expect(result.page).toEqual({
      status: 'checked',
      issues: [{ offset: 0, length: 3, suggestions: ['en'] }]
    });
  });
});

describe('runInSandbox dam', () => {
  it('calls search, get, read and preview', async () => {
    const source = `
      globalThis.search = async ({ text }) => ({ assets: [{ id: text }] });
      globalThis.get = async ({ id }) => (id === 'gone' ? null : { id });
      globalThis.read = async ({ id }) => ({ url: 'https://api.example.com/' + id });
      globalThis.preview = async () => null;`;
    const call = async (entry: 'search' | 'get' | 'read' | 'preview', input: object) =>
      (await run(source, { entry, input: { ...input, config: {} } })).page;
    expect(await call('search', { text: 'a' })).toEqual({ assets: [{ id: 'a' }] });
    expect(await call('get', { id: 'gone' })).toBeNull();
    expect(await call('read', { id: 'x' })).toEqual({ url: 'https://api.example.com/x' });
    expect(await call('preview', { id: 'x' })).toBeNull();
  });
});

describe('runInSandbox', () => {
  it('returns the page of the guest', async () => {
    const { page } = await run(
      `globalThis.pull = async ({ cursor }) => ({ records: [], cursor: 'next', done: cursor === null });`
    );
    expect(page).toEqual({ records: [], cursor: 'next', done: true });
  });

  it('lets the guest request through the host and keeps the credential outside', async () => {
    const seen: string[] = [];
    const { page } = await run(
      `globalThis.pull = async () => {
        const response = await host.fetch({ url: 'https://api.example.com/p', headers: { authorization: 'x' } });
        return { records: [], cursor: JSON.parse(response.body).next, done: true };
      };`,
      {
        credential: 'secret',
        fetch: async request => {
          seen.push(request.url);
          return { status: 200, headers: {}, body: '{"next":"c2"}' };
        }
      }
    );
    expect(seen).toEqual(['https://api.example.com/p']);
    expect(page).toMatchObject({ cursor: 'c2' });
  });

  it('does not give the guest node or the network', async () => {
    const { page } = await run(
      `globalThis.pull = async () => ({
        types: [typeof process, typeof require, typeof fetch, typeof globalThis.XMLHttpRequest]
      });`
    );
    expect(page).toEqual({ types: ['undefined', 'undefined', 'undefined', 'undefined'] });
  });

  it('stops a guest that loops', async () => {
    const error = await run(`globalThis.pull = async () => { for (;;) {} };`).catch(e => e);
    expect(error).toBeInstanceOf(SandboxError);
    expect(error.kind).toBe('limit');
  });

  it('stops a guest that uses too much memory', async () => {
    const error = await run(
      `globalThis.pull = async () => { const a = []; for (;;) a.push('x'.repeat(100000)); };`
    ).catch(e => e);
    expect(error).toBeInstanceOf(SandboxError);
    expect(error.kind).toBe('limit');
  });

  it('stops a guest that makes too many requests', async () => {
    const error = await run(
      `globalThis.pull = async () => {
        for (let i = 0; i < 10; i++) await host.fetch({ url: 'https://api.example.com/' });
        return {};
      };`,
      { fetch: async () => ({ status: 200, headers: {}, body: '' }) }
    ).catch(e => e);
    expect(error).toMatchObject({ kind: 'limit' });
  });

  it('fails when the host refuses a request, also when the guest catches it', async () => {
    const error = await run(
      `globalThis.pull = async () => {
        try { await host.fetch({ url: 'https://evil.example.org/' }); } catch {}
        return { records: [], cursor: null, done: true };
      };`,
      { fetch: (request, policy) => hostFetch(request, policy) }
    ).catch(e => e);
    expect(error).toMatchObject({ kind: 'host_refused' });
  });

  it('reports a guest that throws', async () => {
    const error = await run(`globalThis.pull = async () => { throw new Error('boom'); };`).catch(
      e => e
    );
    expect(error).toMatchObject({ kind: 'guest' });
    expect(error.message).toContain('boom');
  });

  it('refuses a page that is too large', async () => {
    const error = await run(`globalThis.pull = async () => ({ big: 'x'.repeat(20000) });`).catch(
      e => e
    );
    expect(error).toMatchObject({ kind: 'limit' });
  });

  it('calls push with the records it is given', async () => {
    const { page } = await run(
      `globalThis.push = async ({ records }) => ({
        results: records.map(record => ({ id: record.id, status: 'ok' }))
      });`,
      { entry: 'push', input: { records: [{ id: 'a' }, { id: 'b' }], config: {} } }
    );
    expect(page).toEqual({
      results: [
        { id: 'a', status: 'ok' },
        { id: 'b', status: 'ok' }
      ]
    });
  });

  it('fails when the bundle does not define the entry it is called by', async () => {
    const error = await run(`globalThis.pull = async () => ({});`, { entry: 'push' }).catch(e => e);
    expect(error).toMatchObject({ kind: 'guest', message: expect.stringContaining('push') });
  });

  it('refuses an input that is too large', async () => {
    const error = await run(`globalThis.push = async () => ({ results: [] });`, {
      entry: 'push',
      input: { records: [{ big: 'x'.repeat(20_000) }] }
    }).catch(e => e);
    expect(error).toMatchObject({ kind: 'limit' });
  });
});

describe('runInSandbox with warm executors', () => {
  const warm = { ...config, warmExecutors: 1 };

  afterEach(() => stopWarmExecutors());

  it('runs the translate entry, and every run gets an executor of its own', async () => {
    const source = `
      let calls = 0;
      globalThis.translate = async ({ segments }) => ({
        translations: segments.map(s => ({ key: s.key, value: s.source + ' ' + (++calls) }))
      });`;
    const input = { segments: [{ key: 'a', source: 'Tent' }] };
    const first = await run(source, { entry: 'translate', input }, warm);
    const second = await run(source, { entry: 'translate', input }, warm);
    // The guest of the second run does not see what the first left behind
    expect(first.page).toEqual({ translations: [{ key: 'a', value: 'Tent 1' }] });
    expect(second.page).toEqual({ translations: [{ key: 'a', value: 'Tent 1' }] });
  });

  it('still refuses a host that is not approved', async () => {
    const source = `globalThis.translate = async () => host.fetch({ url: 'https://other.example.com/' });`;
    const error = await run(source, { entry: 'translate', input: {} }, warm).catch(e => e);
    expect(error).toBeInstanceOf(SandboxError);
    expect(error.kind).toBe('host_refused');
  });
});

describe('runInSandbox concurrency', () => {
  const limited = { ...config, maxConcurrentPerWorkspace: 8 };
  const slow = `globalThis.pull = async () => { await host.fetch({ url: 'https://api.example.com/' }); return {}; };`;
  const delayed = (ms: number) => async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
    return { status: 200, headers: {}, body: '{}' };
  };

  it('runs the calls of one workspace one at a time and leaves the others alone', async () => {
    const events: string[] = [];
    let letGo = () => {};
    const held = new Promise<void>(resolve => {
      letGo = resolve;
    });
    const start = (workspaceId: string, name: string) =>
      run(
        slow,
        {
          workspaceId,
          fetch: async () => {
            events.push(name);
            await held;
            return { status: 200, headers: {}, body: '{}' };
          }
        },
        limited
      ).then(() => events.push(`${name} done`));
    const all = Promise.all([start('w1', 'w1a'), start('w1', 'w1b'), start('w2', 'w2')]);
    try {
      // Executors take a while to start, and in any order; w2 is not held back by w1a
      await vi.waitFor(() => expect(events).toEqual(expect.arrayContaining(['w1a', 'w2'])), {
        timeout: 5_000
      });
      expect(events).not.toContain('w1b');
    } finally {
      letGo();
    }
    await all;
    // w1b waited for w1a
    expect(events.indexOf('w1b')).toBeGreaterThan(events.indexOf('w1a done'));
  });

  it('fails a run that may not wait when its workspace is full', async () => {
    let started = false;
    const first = run(
      slow,
      {
        workspaceId: 'w1',
        fetch: async () => {
          started = true;
          return delayed(300)();
        }
      },
      limited
    );
    await vi.waitFor(() => expect(started).toBe(true), { timeout: 5_000 });
    await expect(run(slow, { workspaceId: 'w1', maxQueueMs: 0 }, limited)).rejects.toMatchObject({
      kind: 'busy'
    });
    await first;
  });
});

describe('hostFetch', () => {
  const policy: HostFetchPolicy = {
    approvedHosts: ['api.example.com', '*.cdn.example.com'],
    credential: null,
    allowPrivateNetworks: false,
    timeoutMs: 1_000,
    maxResponseBytes: 1_000,
    maxRequestBytes: 1_000
  };

  it.each([
    ['http://api.example.com/', 'https'],
    ['https://other.example.com/', 'not approved'],
    ['https://127.0.0.1/', 'private'],
    ['https://user:pw@api.example.com/', 'user name']
  ])('refuses %s', async (url, message) => {
    await expect(hostFetch({ url }, policy)).rejects.toThrow(HostFetchRefused);
    await expect(hostFetch({ url }, policy)).rejects.toThrow(message);
  });
});
