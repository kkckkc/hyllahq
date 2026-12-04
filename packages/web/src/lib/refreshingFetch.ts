type Options = {
  fetch: (input: Request | string, init?: RequestInit) => Promise<Response>;
  onSessionExpired: () => void;
  lock: <T>(task: () => Promise<T>) => Promise<T>;
};

// For these, a 401 is the answer and refreshing would not help
const NO_REFRESH = ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout'];

/** Wraps fetch so that an expired access token is refreshed and the request retried once. */
export const createRefreshingFetch = (options: Options) => {
  let pending: Promise<boolean> | undefined;

  const refresh = () => {
    pending ??= options
      .lock(async () => (await options.fetch('/api/auth/refresh', { method: 'POST' })).ok)
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };

  return async (request: Request) => {
    const retry = request.clone();
    const response = await options.fetch(request);
    if (response.status !== 401 || NO_REFRESH.includes(new URL(request.url).pathname)) {
      return response;
    }

    if (await refresh()) return options.fetch(retry);

    options.onSessionExpired();
    return response;
  };
};
