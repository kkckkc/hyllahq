import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRegistryClient, durationSeconds, RegistryError } from './registryClient';
import { newRegistryKey } from './registryKeys';
import { FAKE_CLIENT_ID, startFakeEuRegistry } from './testing/fakeEuRegistry';

const key = newRegistryKey();
let fake: Awaited<ReturnType<typeof startFakeEuRegistry>>;
const sleep = vi.fn(async (_ms: number) => undefined);

const client = (more: Partial<Parameters<typeof createRegistryClient>[0]> = {}) =>
  createRegistryClient({
    environment: 'acceptance',
    clientId: FAKE_CLIENT_ID,
    keyId: key.id,
    privateKey: key.privatePem,
    url: fake.url,
    sleep,
    ...more
  });

const body = (...identifiers: string[]) =>
  JSON.stringify({
    productGroup: 'BATTERIES',
    productSubGroup: 'EVB',
    submissionItems: identifiers.map(uniqueProductIdentifier => ({ uniqueProductIdentifier }))
  });

beforeEach(async () => {
  sleep.mockClear();
  fake = await startFakeEuRegistry();
  fake.keys.set(key.id, key.publicPem);
});
afterEach(() => fake.close());

const errorOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason
  );
  expect(error).toBeInstanceOf(RegistryError);
  return error as RegistryError;
};

describe('the client of the EU registry', () => {
  it('signs in once with an assertion the registry can verify', async () => {
    const registry = client();
    await registry.check();
    await registry.check();
    expect(fake.tokens()).toBe(1);
    expect(key.id).toMatch(/^[\w-]{43}$/);
  });

  it('submits, follows the task and reads every page of its items', async () => {
    const registry = client();
    fake.behavior.pendingLooks = 1;
    const accepted = await registry.submit(body('https://a/1', 'https://a/2', 'https://a/3'), 'k');
    expect(accepted).toEqual({ taskId: 'task_1', waitSeconds: 2 });
    expect(await registry.submit(body('https://a/1', 'https://a/2', 'https://a/3'), 'k')).toEqual(
      accepted
    );
    expect(await registry.getTask('task_1')).toEqual({ state: 'processing' });
    expect(await registry.getTask('task_1')).toEqual({ state: 'succeeded' });
    const items = await registry.listTaskItems('task_1');
    expect(items.map(item => item.identifier)).toEqual([
      'https://a/1',
      'https://a/2',
      'https://a/3'
    ]);
    expect(await registry.findRegistration('https://a/3')).toBe(items[2]!.registrationId);
    expect(await registry.findRegistration('https://a/4')).toBeNull();
  });

  it('tells apart what can be tried again, what is denied and what is refused', async () => {
    const registry = client();
    await registry.submit(body('https://a/1'), 'k');
    expect(await errorOf(registry.submit(body('https://a/2'), 'k'))).toMatchObject({
      kind: 'refused',
      message: expect.stringContaining('CONFLICT_IDEMPOTENCY_KEY_ALREADY_USED')
    });
    for (const [status, code, kind] of [
      [500, 'INTERNAL', 'temporary'],
      [422, 'VALIDATION_UNAVAILABLE', 'temporary'],
      [422, 'INVALID', 'refused'],
      [400, 'BAD_REQUEST', 'refused']
    ] as const) {
      fake.behavior.refuse = { status, body: { message: 'No', code } };
      expect((await errorOf(registry.submit(body('https://a/3'), 'n'))).kind, code).toBe(kind);
    }
    expect((await errorOf(registry.getTask('unknown'))).kind).toBe('temporary');
    fake.behavior.denied = true;
    expect(await errorOf(registry.check())).toMatchObject({
      kind: 'access',
      message: expect.stringContaining('not eligible')
    });
    expect((await errorOf(client().check())).message).toContain('invalid_client');
    expect((await errorOf(client({ url: 'http://127.0.0.1:1' }).check())).kind).toBe('temporary');
  });

  it('waits as long as the registry asks, but not for long', async () => {
    fake.behavior.throttle = 7;
    await client().check();
    expect(sleep.mock.calls).toEqual([[7000]]);
    fake.behavior.throttle = 600;
    expect((await errorOf(client().check())).kind).toBe('temporary');
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('never shows the key', async () => {
    const error = await errorOf(
      client({ privateKey: `${key.privatePem.slice(0, 80)}broken` }).check()
    );
    expect(error.kind).toBe('access');
    expect(error.message).not.toContain('PRIVATE KEY');
  });

  it('reads durations', () => {
    expect(durationSeconds('PT10S')).toBe(10);
    expect(durationSeconds('PT1H2M3.5S')).toBe(3723);
    expect(durationSeconds('PT')).toBeNull();
    expect(durationSeconds('soon')).toBeNull();
  });
});
