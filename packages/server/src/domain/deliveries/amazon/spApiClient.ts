import type { AmazonIssue, AmazonSettings } from '@hyllahq/api-types/amazon';
import { findMarketplace } from '@hyllahq/api-types/amazon';
import { z } from 'zod';
import { DeliveryError, scrubMessage } from '../deliveryErrors';

// The request and response shapes follow the SP-API reference of the Listings Items API
// (2021-08-01) and Product Type Definitions API (2020-09-01). They have not been run against
// Amazon itself.

const HOSTS = {
  na: 'https://sellingpartnerapi-na.amazon.com',
  eu: 'https://sellingpartnerapi-eu.amazon.com',
  fe: 'https://sellingpartnerapi-fe.amazon.com'
} as const;
const TOKEN_URL = 'https://api.amazon.com/auth/o2/token';

/** Amazon allows 5 requests a second on the operations used here. */
const REQUEST_GAP_MS = 200;
const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 30_000;

export const amazonSecretSchema = z.object({
  client_secret: z.string().min(1),
  refresh_token: z.string().min(1)
});

export type SubmissionResult = { accepted: boolean; issues: AmazonIssue[] };

export type ListingState = {
  asin: string | null;
  buyable: boolean;
  discoverable: boolean;
  issues: AmazonIssue[];
};

export type ListingBody = {
  productType: string;
  requirements: 'LISTING';
  attributes: Record<string, unknown>;
};

export type ListingPatch = {
  productType: string;
  patches: { op: 'replace'; path: string; value: unknown }[];
};

const issueSchema = z.object({
  severity: z.enum(['ERROR', 'WARNING', 'INFO']).catch('ERROR'),
  code: z.coerce.string().catch(''),
  message: z.string().catch(''),
  attributeNames: z.array(z.string()).optional(),
  attributeName: z.string().optional()
});

const issuesOf = (raw: unknown): AmazonIssue[] =>
  z
    .array(issueSchema)
    .catch([])
    .parse(raw ?? [])
    .map(({ severity, code, message, attributeNames, attributeName }) => ({
      severity,
      code,
      message,
      attributes: attributeNames ?? (attributeName === undefined ? [] : [attributeName])
    }));

export type SpApiOptions = {
  settings: Pick<AmazonSettings, 'marketplace_id' | 'seller_id' | 'client_id'>;
  /** The stored credential: JSON with client_secret and refresh_token. */
  secret: string;
  /** Replaces the hosts of Amazon, for tests. */
  apiUrl?: string | undefined;
  signal?: AbortSignal | undefined;
  sleep?: (ms: number) => Promise<unknown>;
};

export const createSpApiClient = (options: SpApiOptions) => {
  const { settings, apiUrl, signal } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise(done => setTimeout(done, ms)));
  const marketplace = findMarketplace(settings.marketplace_id);
  if (marketplace === undefined) throw new DeliveryError('The marketplace is not known', true);
  const credential = amazonSecretSchema.safeParse(
    (() => {
      try {
        return JSON.parse(options.secret) as unknown;
      } catch {
        return null;
      }
    })()
  );
  if (!credential.success) throw new DeliveryError('The stored credential cannot be read', true);
  const { client_secret, refresh_token } = credential.data;
  const host = apiUrl ?? HOSTS[marketplace.region];
  const secrets = [client_secret, refresh_token];
  let token: { value: string; expires: number } | undefined;
  let last = 0;

  const fail = (message: string, permanent: boolean) =>
    new DeliveryError(scrubMessage(message, [...secrets, token?.value]), permanent);

  const fetchSafely = async (url: string, init: RequestInit) => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      return await fetch(url, {
        ...init,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      });
    } catch (error) {
      throw fail(`Amazon could not be reached: ${(error as Error).message}`, false);
    }
  };

  const accessToken = async () => {
    if (token && token.expires > Date.now()) return token.value;
    const response = await fetchSafely(apiUrl ? `${apiUrl}/auth/o2/token` : TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token,
        client_id: settings.client_id,
        client_secret
      }).toString()
    });
    if (!response.ok) {
      throw fail(
        `Amazon refused the credentials (${response.status})`,
        response.status < 500 && response.status !== 429
      );
    }
    const body = z
      .object({ access_token: z.string(), expires_in: z.number().catch(3600) })
      .safeParse(await response.json().catch(() => null));
    if (!body.success) throw fail('Amazon gave no access token', false);
    token = {
      value: body.data.access_token,
      expires: Date.now() + (body.data.expires_in - 60) * 1000
    };
    return token.value;
  };

  /** Sends one request, waiting out throttling. Resolves with any status but auth and server errors. */
  const request = async (
    method: string,
    path: string,
    query: Record<string, string>,
    body?: unknown
  ) => {
    const url = `${host}${path}?${new URLSearchParams(query).toString()}`;
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      const wait = last + REQUEST_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const authorization = await accessToken();
      last = Date.now();
      const response = await fetchSafely(url, {
        method,
        headers: {
          'x-amz-access-token': authorization,
          'user-agent': 'HyllaHQ',
          ...(body === undefined ? {} : { 'content-type': 'application/json' })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      if (response.status === 429 && attempt < MAX_ATTEMPTS) {
        const after = Number(response.headers.get('retry-after'));
        await sleep(after > 0 ? Math.min(after, 60) * 1000 : 500 * 2 ** attempt);
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw fail(`Amazon denied access (${response.status})`, true);
      }
      if (response.status === 429 || response.status >= 500) {
        throw fail(`Amazon could not take the request (${response.status})`, false);
      }
      const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      return { status: response.status, json };
    }
  };

  const errorsOf = (json: Record<string, unknown> | null) =>
    issuesOf(
      (Array.isArray(json?.['errors']) ? (json['errors'] as object[]) : []).map(error => ({
        ...error,
        severity: 'ERROR'
      }))
    );

  const listingPath = (sku: string) =>
    `/listings/2021-08-01/items/${encodeURIComponent(settings.seller_id)}/${encodeURIComponent(sku)}`;
  const listingQuery = {
    marketplaceIds: settings.marketplace_id,
    issueLocale: marketplace.language_tag
  };

  /** What a put, patch or delete answered; a request Amazon cannot take refuses the item. */
  const submit = async (method: string, sku: string, body?: unknown): Promise<SubmissionResult> => {
    const { status, json } = await request(method, listingPath(sku), listingQuery, body);
    if (status >= 400) {
      const issues = errorsOf(json);
      return {
        accepted: false,
        issues: issues.length
          ? issues
          : [
              {
                severity: 'ERROR',
                code: String(status),
                message: 'Amazon refused it',
                attributes: []
              }
            ]
      };
    }
    return { accepted: json?.['status'] === 'ACCEPTED', issues: issuesOf(json?.['issues']) };
  };

  const definitions = async (path: string, query: Record<string, string>) => {
    const { status, json } = await request('GET', `/definitions/2020-09-01/${path}`, {
      marketplaceIds: settings.marketplace_id,
      ...query
    });
    if (status >= 400 || json === null) {
      throw fail(errorsOf(json)[0]?.message || `Amazon answered ${status}`, true);
    }
    return json;
  };

  return {
    putListing: (sku: string, body: ListingBody) => submit('PUT', sku, body),
    patchListing: (sku: string, body: ListingPatch) => submit('PATCH', sku, body),
    deleteListing: async (sku: string) => {
      const { status, json } = await request('DELETE', listingPath(sku), listingQuery);
      // Gone already is as good as deleted
      if (status === 404) return { accepted: true, issues: [] };
      return {
        accepted: status < 400 && json?.['status'] === 'ACCEPTED',
        issues: status < 400 ? issuesOf(json?.['issues']) : errorsOf(json)
      };
    },
    getListing: async (sku: string): Promise<ListingState | null> => {
      const { status, json } = await request('GET', listingPath(sku), {
        ...listingQuery,
        includedData: 'summaries,issues'
      });
      if (status === 404) return null;
      if (status >= 400)
        throw fail(errorsOf(json)[0]?.message || `Amazon answered ${status}`, true);
      const summary = z
        .array(z.object({ asin: z.string().optional(), status: z.array(z.string()).catch([]) }))
        .catch([])
        .parse(json?.['summaries'] ?? [])[0];
      return {
        asin: summary?.asin ?? null,
        buyable: summary?.status.includes('BUYABLE') ?? false,
        discoverable: summary?.status.includes('DISCOVERABLE') ?? false,
        issues: issuesOf(json?.['issues'])
      };
    },
    searchProductTypes: async (keywords: string) => {
      const json = await definitions('productTypes', { keywords });
      return z
        .array(z.object({ name: z.string(), displayName: z.string().optional() }))
        .catch([])
        .parse(json['productTypes'])
        .map(({ name, displayName }) => ({ name, display_name: displayName ?? name }));
    },
    getProductTypeSchema: async (productType: string) => {
      const json = await definitions(`productTypes/${encodeURIComponent(productType)}`, {
        sellerId: settings.seller_id,
        requirements: 'LISTING',
        requirementsEnforced: 'ENFORCED',
        locale: marketplace.language_tag
      });
      const link = z.object({ link: z.object({ resource: z.url() }) }).safeParse(json['schema'])
        .data?.link.resource;
      if (link === undefined || (!apiUrl && !link.startsWith('https:'))) {
        throw fail('Amazon gave no link to the schema', false);
      }
      // A signed link, which takes no token
      const response = await fetchSafely(link, {});
      if (!response.ok) throw fail(`The schema could not be fetched (${response.status})`, false);
      return (await response.json()) as Record<string, unknown>;
    }
  };
};

export type SpApiClient = ReturnType<typeof createSpApiClient>;
