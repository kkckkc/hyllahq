import { describe, expect, it, vi } from 'vitest';
import { createRefreshingFetch } from './refreshingFetch';

const request = (path: string) => new Request(`http://localhost${path}`);

const setup = (refreshStatus: number) => {
  let signedIn = false;
  let generation = 'initial';
  let lockQueue = Promise.resolve();
  const lock = <T>(task: () => Promise<T>) => {
    const result = lockQueue.then(task);
    lockQueue = result.then(
      () => {},
      () => {}
    );
    return result;
  };
  const fetch = vi.fn(async (input: Request | string) => {
    if (input === '/api/auth/refresh') {
      signedIn = refreshStatus === 200;
      return new Response(null, { status: refreshStatus });
    }
    return new Response(null, { status: signedIn ? 200 : 401 });
  });
  const onSessionExpired = vi.fn();
  const refreshingFetch = createRefreshingFetch({
    fetch,
    onSessionExpired,
    lock,
    getSessionGeneration: () => generation
  });
  const refreshCalls = () => fetch.mock.calls.filter(([i]) => i === '/api/auth/refresh').length;
  const switchSession = () => {
    generation = 'switched';
    signedIn = true;
  };
  return { refreshingFetch, onSessionExpired, refreshCalls, fetch, lock, switchSession };
};

describe('createRefreshingFetch', () => {
  it('refreshes once for concurrent requests and retries them', async () => {
    const { refreshingFetch, refreshCalls } = setup(200);

    const responses = await Promise.all([
      refreshingFetch(request('/api/a')),
      refreshingFetch(request('/api/b'))
    ]);

    expect(responses.map(r => r.status)).toEqual([200, 200]);
    expect(refreshCalls()).toBe(1);
  });

  it('reports an expired session when refreshing fails', async () => {
    const { refreshingFetch, onSessionExpired } = setup(401);

    expect((await refreshingFetch(request('/api/a'))).status).toBe(401);
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it.each(['/api/auth/login', '/api/dev/switch-user'])(
    'does not refresh a 401 from %s',
    async path => {
      const { refreshingFetch, refreshCalls, onSessionExpired } = setup(200);

      expect((await refreshingFetch(request(path))).status).toBe(401);
      expect(refreshCalls()).toBe(0);
      expect(onSessionExpired).not.toHaveBeenCalled();
    }
  );

  it('skips a refresh queued behind a successful switch', async () => {
    const { refreshingFetch, refreshCalls, onSessionExpired, fetch, lock, switchSession } =
      setup(200);
    const finishSwitch = Promise.withResolvers<void>();
    const switching = lock(async () => {
      await finishSwitch.promise;
      switchSession();
    });

    const pending = refreshingFetch(request('/api/a'));
    await Promise.resolve();
    finishSwitch.resolve();
    await switching;

    expect((await pending).status).toBe(401);
    expect(refreshCalls()).toBe(0);
    expect(fetch).toHaveBeenCalledOnce();
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect((await refreshingFetch(request('/api/b'))).status).toBe(200);
  });

  it.each([200, 401])(
    'ignores a refresh returning %i when a switch takes the lock next',
    async status => {
      const { refreshingFetch, onSessionExpired, fetch, lock, switchSession } = setup(200);
      const refreshStarted = Promise.withResolvers<void>();
      const finishRefresh = Promise.withResolvers<Response>();
      fetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
      fetch.mockImplementationOnce(() => {
        refreshStarted.resolve();
        return finishRefresh.promise;
      });

      const pending = refreshingFetch(request('/api/a'));
      await refreshStarted.promise;
      const switching = lock(async () => switchSession());
      finishRefresh.resolve(new Response(null, { status }));
      await switching;

      expect((await pending).status).toBe(401);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(onSessionExpired).not.toHaveBeenCalled();
    }
  );
});
