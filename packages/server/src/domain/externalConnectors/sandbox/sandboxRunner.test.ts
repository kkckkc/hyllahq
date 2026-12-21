import { afterEach, describe, expect, it } from 'vitest';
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
  rule: { cpuMs: 50, wallClockMs: 250 }
};

const run = (source: string, rest: Partial<SandboxRun> = {}, limits = config) =>
  runInSandbox(
    {
      source,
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
