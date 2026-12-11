import { describe, expect, it, vi } from 'vitest';
import { createRefreshingFetch } from './refreshingFetch';

const request = (path: string) => new Request(`http://localhost${path}`);

const setup = (refreshStatus: number) => {
  let signedIn = false;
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
    lock: task => task()
  });
  const refreshCalls = () => fetch.mock.calls.filter(([i]) => i === '/api/auth/refresh').length;
  return { refreshingFetch, onSessionExpired, refreshCalls };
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

  it('does not refresh after a failed login', async () => {
    const { refreshingFetch, refreshCalls } = setup(200);

    expect((await refreshingFetch(request('/api/auth/login'))).status).toBe(401);
    expect(refreshCalls()).toBe(0);
  });
});
