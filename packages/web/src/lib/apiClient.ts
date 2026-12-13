import { contract } from '@hyllahq/api-types/contract';
import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { createRefreshingFetch } from './refreshingFetch';

const sessionGenerationCookie = 'hq_dev_session_generation=';
let sessionExpiredHandler = () => {};

export const onSessionExpired = (handler: () => void) => {
  sessionExpiredHandler = handler;
};

// Refresh and user switching both replace cookies shared by tabs on this origin.
export const withSessionLock = <T>(task: () => Promise<T>) =>
  navigator.locks.request('hyllahq-refresh', task);

// Share the generation through the same cookie jar as the auth session.
const getSessionGeneration = () =>
  document.cookie
    .split(/;\s*/)
    .find(cookie => cookie.startsWith(sessionGenerationCookie))
    ?.slice(sessionGenerationCookie.length) ?? null;

export const markSessionChanged = () => {
  // biome-ignore lint/suspicious/noDocumentCookie: Use the same cookie API to read and write the generation across browsers.
  document.cookie = `${sessionGenerationCookie}${crypto.randomUUID()}; Path=/; SameSite=Lax`;
};

/** fetch for API calls made outside the client, such as file uploads, that refreshes the session. */
export const fetchWithRefresh = createRefreshingFetch({
  fetch: (input, init) => fetch(input, init),
  onSessionExpired: () => sessionExpiredHandler(),
  lock: withSessionLock,
  getSessionGeneration
});

const link = new OpenAPILink(contract, {
  // Read when a call is made, so that modules using the client load without a browser
  url: () => `${window.location.origin}/api`,
  fetch: request => fetchWithRefresh(request)
});

export const api: JsonifiedClient<ContractRouterClient<typeof contract>> = createORPCClient(link);
