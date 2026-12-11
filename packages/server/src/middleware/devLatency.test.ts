import { afterEach, describe, expect, it, vi } from 'vitest';
import { H3 } from 'h3';
import { createDevLatencyMiddleware } from './devLatency';

const appWith = (dev: { apiDelayMs: number; apiDelayVarianceMs: number }) => {
  const app = new H3();
  app.use(createDevLatencyMiddleware({ ...dev, userSwitcherEnabled: false }));
  app.get('/ping', () => 'pong');
  return app;
};

describe('createDevLatencyMiddleware', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not delay when no delay is configured', async () => {
    const response = await appWith({
      apiDelayMs: 0,
      apiDelayVarianceMs: 100
    }).request('/ping');

    expect(await response.text()).toBe('pong');
  });

  it('delays each request by the configured time', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    let done = false;
    const pending = (async () => {
      const response = await appWith({
        apiDelayMs: 300,
        apiDelayVarianceMs: 100
      }).request('/ping');
      done = true;
      return response;
    })();

    await vi.advanceTimersByTimeAsync(299);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await (await pending).text()).toBe('pong');
  });

  it('varies the delay by at most the variance', async () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, 'random');
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const app = appWith({ apiDelayMs: 100, apiDelayVarianceMs: 50 });

    for (const [value, expected] of [
      [0, 50],
      [1, 150]
    ] as const) {
      random.mockReturnValue(value);
      const pending = app.request('/ping');
      await vi.advanceTimersByTimeAsync(200);
      await pending;
      expect(setTimeoutSpy.mock.calls.some(([, ms]) => ms === expected)).toBe(true);
    }
  });
});
