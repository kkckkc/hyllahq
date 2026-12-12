type SessionGeneration = string | null;

type Options = {
  fetch: (input: Request | string, init?: RequestInit) => Promise<Response>;
  onSessionExpired: () => void;
  lock: <T>(task: () => Promise<T>) => Promise<T>;
  getSessionGeneration: () => SessionGeneration;
};

// For these, a 401 is the answer and refreshing would not help
const NO_REFRESH = [
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/dev/switch-user'
];

/** Wraps fetch so that an expired access token is refreshed and the request retried once. */
export const createRefreshingFetch = (options: Options) => {
  const pending = new Map<SessionGeneration, Promise<boolean>>();

  const refresh = (generation: SessionGeneration) => {
    const existing = pending.get(generation);
    if (existing) return existing;

    const refreshing = options
      .lock(async () => {
        if (options.getSessionGeneration() !== generation) return false;
        return (await options.fetch('/api/auth/refresh', { method: 'POST' })).ok;
      })
      .finally(() => {
        pending.delete(generation);
      });
    pending.set(generation, refreshing);
    return refreshing;
  };

  return async (request: Request) => {
    if (NO_REFRESH.includes(new URL(request.url).pathname)) return options.fetch(request);

    const generation = options.getSessionGeneration();
    const retry = request.clone();
    const response = await options.fetch(request);
    if (response.status !== 401 || options.getSessionGeneration() !== generation) return response;

    const refreshed = await refresh(generation);
    return options.lock(async () => {
      // The switch can take the lock between refresh and retry.
      if (options.getSessionGeneration() !== generation) return response;
      if (refreshed) return options.fetch(retry);
      options.onSessionExpired();
      return response;
    });
  };
};
