import { contract } from '@hyllahq/api-types/contract';
import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { createRefreshingFetch } from './refreshingFetch';

let sessionExpiredHandler = () => {};

export const onSessionExpired = (handler: () => void) => {
  sessionExpiredHandler = handler;
};

/** fetch for API calls made outside the client, such as file uploads, that refreshes the session. */
export const fetchWithRefresh = createRefreshingFetch({
  fetch: (input, init) => fetch(input, init),
  onSessionExpired: () => sessionExpiredHandler(),
  // Refresh tokens work only once, so tabs must not refresh at the same time
  lock: task => navigator.locks.request('hyllahq-refresh', task)
});

const link = new OpenAPILink(contract, {
  url: `${window.location.origin}/api`,
  fetch: request => fetchWithRefresh(request)
});

export const api: JsonifiedClient<ContractRouterClient<typeof contract>> = createORPCClient(link);
