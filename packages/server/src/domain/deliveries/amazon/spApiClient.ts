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
/** The static sandbox, which answers set requests with set responses and changes nothing. */
const SANDBOX_HOSTS = {
  na: 'https://sandbox.sellingpartnerapi-na.amazon.com',
  eu: 'https://sandbox.sellingpartnerapi-eu.amazon.com',
  fe: 'https://sandbox.sellingpartnerapi-fe.amazon.com'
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

/** What Amazon would say about a listing, had it been sent. */
export type PreviewResult = { valid: boolean; asin: string | null; issues: AmazonIssue[] };

/** An answer of Amazon, without the token or anything else that was sent. */
export type SpApiExchange = {
  method: string;
  path: string;
  status: number;
  headers: Record<string, string>;
  json: unknown;
};

const RECORDED_HEADERS = ['x-amzn-ratelimit-limit', 'x-amzn-requestid', 'retry-after'];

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

/** Only what concerns a marketplace, of what Amazon may say for several. */
const issuesIn = (raw: unknown, marketplaceId: string): AmazonIssue[] =>
  issuesOf(
    Array.isArray(raw)
      ? raw.filter(issue => {
          const ids = (issue as { marketplaceIds?: unknown } | null)?.marketplaceIds;
          return !Array.isArray(ids) || ids.length === 0 || ids.includes(marketplaceId);
        })
      : raw
  );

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
  /** Asks the static sandbox instead of Amazon proper; the credential must be a sandbox one. */
  sandbox?: boolean;
  /** Called with each answer but that to the request for a token. */
  onResponse?: ((exchange: SpApiExchange) => void) | undefined;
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
  const host = apiUrl ?? (options.sandbox ? SANDBOX_HOSTS : HOSTS)[marketplace.region];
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

  const readJson = async (method: string, path: string, response: Response) => {
    const json = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    options.onResponse?.({
      method,
      path,
      status: response.status,
      headers: Object.fromEntries(
        RECORDED_HEADERS.flatMap(name => {
          const value = response.headers.get(name);
          return value === null ? [] : [[name, value]];
        })
      ),
      json
    });
    return json;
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
      const json = await readJson(method, path, response);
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
      return { status: response.status, json };
    }
  };

  const errorsOf = (json: Record<string, unknown> | null) =>
    issuesOf(
      (Array.isArray(json?.['errors'])
        ? (json['errors'] as { message?: unknown; details?: unknown }[])
        : []
      ).map(error => ({
        ...error,
        message:
          typeof error.details === 'string' && error.details && error.details !== error.message
            ? [error.message, error.details].filter(Boolean).join(': ')
            : error.message,
        severity: 'ERROR'
      }))
    );

  const refusalOf = (status: number, json: Record<string, unknown> | null): AmazonIssue[] => {
    const issues = errorsOf(json);
    return issues.length > 0
      ? issues
      : [{ severity: 'ERROR', code: String(status), message: 'Amazon refused it', attributes: [] }];
  };

  /** Whether an entry is about our marketplace, as Amazon may answer for several. */
  const isOurs = (entry: { marketplaceId?: string | undefined }) =>
    entry.marketplaceId === undefined || entry.marketplaceId === settings.marketplace_id;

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
      return { accepted: false, issues: refusalOf(status, json) };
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

  /** Where the schema of a product type is, by a signed link. */
  const getProductTypeLink = async (productType: string) => {
    const json = await definitions(`productTypes/${encodeURIComponent(productType)}`, {
      sellerId: settings.seller_id,
      requirements: 'LISTING',
      requirementsEnforced: 'ENFORCED',
      locale: marketplace.schema_locale ?? marketplace.language_tag
    });
    const link = z.object({ link: z.object({ resource: z.url() }) }).safeParse(json['schema']).data
      ?.link.resource;
    if (link === undefined || (!apiUrl && !link.startsWith('https:'))) {
      throw fail('Amazon gave no link to the schema', false);
    }
    return link;
  };

  return {
    /** Asks what Amazon would say about a listing. Nothing is listed or changed. */
    previewListing: async (sku: string, body: ListingBody): Promise<PreviewResult> => {
      const query = {
        ...listingQuery,
        mode: 'VALIDATION_PREVIEW',
        includedData: 'identifiers,issues'
      };
      const { status, json } = await request('PUT', listingPath(sku), query, body);
      if (status >= 400) return { valid: false, asin: null, issues: refusalOf(status, json) };
      const identifiers = z
        .array(z.object({ marketplaceId: z.string().optional(), asin: z.string().optional() }))
        .catch([])
        .parse(json?.['identifiers'] ?? []);
      return {
        valid: json?.['status'] === 'VALID',
        asin: identifiers.find(isOurs)?.asin ?? null,
        issues: issuesIn(json?.['issues'], settings.marketplace_id)
      };
    },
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
        .array(
          z.object({
            marketplaceId: z.string().optional(),
            asin: z.string().optional(),
            status: z.array(z.string()).catch([])
          })
        )
        .catch([])
        .parse(json?.['summaries'] ?? [])
        .find(isOurs);
      return {
        asin: summary?.asin ?? null,
        buyable: summary?.status.includes('BUYABLE') ?? false,
        discoverable: summary?.status.includes('DISCOVERABLE') ?? false,
        issues: issuesIn(json?.['issues'], settings.marketplace_id)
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
    getProductTypeLink,
    getProductTypeSchema: async (productType: string) => {
      const link = await getProductTypeLink(productType);
      // A signed link, which takes no token
      const response = await fetchSafely(link, {});
      if (!response.ok) throw fail(`The schema could not be fetched (${response.status})`, false);
      const schema = await readJson('GET', `schema/${productType}`, response);
      if (schema === null) throw fail('The schema could not be read', false);
      return schema;
    }
  };
};

export type SpApiClient = ReturnType<typeof createSpApiClient>;
