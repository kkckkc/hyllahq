import type { MerchantItemIssue, MerchantSettings } from '@hyllahq/api-types/googleMerchant';
import { merchantSecretSchema } from '@hyllahq/api-types/googleMerchant';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { DeliveryError, scrubMessage } from '../deliveryErrors';

// The request and response shapes follow the reference of the Merchant API (products v1). They
// have not been run against Google itself.

const API_URL = 'https://merchantapi.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/content';

const REQUEST_GAP_MS = 50;
const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 30_000;

/** What Google refuses a product for. */
export type MerchantIssue = { field: string | null; message: string };

export type MerchantSubmission = { accepted: boolean; issues: MerchantIssue[] };

export type MerchantProductInput = {
  offerId: string;
  contentLanguage: string;
  feedLabel: string;
  productAttributes: Record<string, unknown>;
};

/** How a product stands once Google has processed it. */
export type MerchantProductState = Pick<
  MerchantProductInput,
  'offerId' | 'contentLanguage' | 'feedLabel'
> & {
  /** Only for local listings, which are not what a delivery puts in. */
  local: boolean;
  /** One entry per problem and place, as Google gives them. */
  issues: MerchantItemIssue[];
  approved: boolean;
  disapproved: boolean;
};

/** How many products are asked for at a time; Google allows 1000. */
const PAGE_SIZE = 250;

const countriesSchema = z.array(z.string()).catch([]);
const text = z.string().catch('');

// Google leaves out what is empty, and what cannot be read of one product must not hide the rest
const productsSchema = z.object({
  products: z
    .array(
      z.object({
        offerId: text,
        contentLanguage: text,
        feedLabel: text,
        legacyLocal: z.boolean().catch(false),
        productStatus: z
          .object({
            destinationStatuses: z
              .array(
                z.object({
                  approvedCountries: countriesSchema,
                  disapprovedCountries: countriesSchema
                })
              )
              .catch([]),
            itemLevelIssues: z
              .array(
                z.object({
                  code: text,
                  severity: z
                    .enum(['DISAPPROVED', 'DEMOTED', 'NOT_IMPACTED', 'SEVERITY_UNSPECIFIED'])
                    .catch('SEVERITY_UNSPECIFIED'),
                  attribute: text,
                  description: text,
                  detail: text,
                  applicableCountries: countriesSchema
                })
              )
              .catch([])
          })
          .catch({ destinationStatuses: [], itemLevelIssues: [] })
      })
    )
    .default([]),
  nextPageToken: text
});

const errorSchema = z.object({
  error: z.object({
    message: z.string().catch(''),
    details: z
      .array(
        z.object({
          fieldViolations: z
            .array(z.object({ field: z.string().catch(''), description: z.string().catch('') }))
            .optional()
        })
      )
      .catch([])
      .optional()
  })
});

/** What a refused request says: a message for each field Google names, or else its own. */
const issuesOf = (json: unknown, status: number): MerchantIssue[] => {
  const parsed = errorSchema.safeParse(json);
  if (!parsed.success) return [{ field: null, message: `Google refused it (${status})` }];
  const { message, details } = parsed.data.error;
  const violations = (details ?? []).flatMap(detail => detail.fieldViolations ?? []);
  if (violations.length > 0) {
    return violations.map(({ field, description }) => ({
      field: field === '' ? null : field,
      message: description || message
    }));
  }
  return [{ field: null, message: message || `Google refused it (${status})` }];
};

export type MerchantOptions = {
  settings: Pick<MerchantSettings, 'merchant_id' | 'data_source'>;
  /** The stored credential: the JSON key of a service account. */
  secret: string;
  /** Replaces the hosts of Google, for tests. */
  apiUrl?: string | undefined;
  signal?: AbortSignal | undefined;
  sleep?: (ms: number) => Promise<unknown>;
};

export const createMerchantClient = (options: MerchantOptions) => {
  const { settings, apiUrl, signal } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise(done => setTimeout(done, ms)));
  const credential = merchantSecretSchema.safeParse(
    (() => {
      try {
        return JSON.parse(options.secret) as unknown;
      } catch {
        return null;
      }
    })()
  );
  if (!credential.success) throw new DeliveryError('The stored credential cannot be read', true);
  const { client_email, private_key } = credential.data;
  const host = apiUrl ?? API_URL;
  const tokenUrl = apiUrl ? `${apiUrl}/token` : TOKEN_URL;
  const secrets = [options.secret, private_key];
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
      throw fail(`Google could not be reached: ${(error as Error).message}`, false);
    }
  };

  const accessToken = async () => {
    if (token && token.expires > Date.now()) return token.value;
    let assertion: string;
    try {
      assertion = jwt.sign({ scope: SCOPE }, private_key, {
        algorithm: 'RS256',
        issuer: client_email,
        audience: tokenUrl,
        expiresIn: 3600
      });
    } catch {
      throw fail('The key of the service account cannot be used to sign', true);
    }
    const response = await fetchSafely(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion
      }).toString()
    });
    if (!response.ok) {
      throw fail(
        `Google refused the service account (${response.status})`,
        response.status < 500 && response.status !== 429
      );
    }
    const body = z
      .object({ access_token: z.string(), expires_in: z.number().catch(3600) })
      .safeParse(await response.json().catch(() => null));
    if (!body.success) throw fail('Google gave no access token', false);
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
          authorization: `Bearer ${authorization}`,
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
        throw fail(`Google denied access (${response.status})`, true);
      }
      if (response.status === 429 || response.status >= 500) {
        throw fail(`Google could not take the request (${response.status})`, false);
      }
      const json = (await response.json().catch(() => null)) as unknown;
      return { status: response.status, json };
    }
  };

  const accountPath = `/products/v1/accounts/${encodeURIComponent(settings.merchant_id)}`;
  const productsPath = `${accountPath}/productInputs`;
  const query = { dataSource: settings.data_source };

  return {
    /** A page of the products of the whole account, as processed, and the token of the next. */
    listProducts: async (
      pageToken?: string
    ): Promise<{ products: MerchantProductState[]; next: string | undefined }> => {
      const { status, json } = await request('GET', `${accountPath}/products`, {
        pageSize: String(PAGE_SIZE),
        ...(pageToken === undefined ? {} : { pageToken })
      });
      if (status >= 400) {
        throw fail(`Google did not list the products: ${issuesOf(json, status)[0]!.message}`, true);
      }
      const page = productsSchema.safeParse(json);
      if (!page.success) throw fail('Google gave a list of products that cannot be read', false);
      return {
        products: page.data.products.map(({ legacyLocal, productStatus, ...product }) => ({
          ...product,
          local: legacyLocal,
          approved: productStatus.destinationStatuses.some(one => one.approvedCountries.length > 0),
          disapproved: productStatus.destinationStatuses.some(
            one => one.disapprovedCountries.length > 0
          ),
          issues: productStatus.itemLevelIssues.map(issue => ({
            severity: issue.severity,
            code: issue.code,
            attribute: issue.attribute === '' ? null : issue.attribute,
            message: [issue.description, issue.detail].filter(Boolean).join(': ') || issue.code,
            countries: issue.applicableCountries
          }))
        })),
        next: page.data.nextPageToken === '' ? undefined : page.data.nextPageToken
      };
    },
    /** Puts a product in the data source, replacing the one with the same id. */
    insertProduct: async (product: MerchantProductInput): Promise<MerchantSubmission> => {
      const { status, json } = await request('POST', `${productsPath}:insert`, query, product);
      if (status >= 400) return { accepted: false, issues: issuesOf(json, status) };
      return { accepted: true, issues: [] };
    },
    /** Takes a product out of the data source. A product that is gone already is as good. */
    deleteProduct: async (
      product: Pick<MerchantProductInput, 'offerId' | 'contentLanguage' | 'feedLabel'>
    ): Promise<MerchantSubmission> => {
      const name = [product.contentLanguage, product.feedLabel, product.offerId].join('~');
      const { status, json } = await request(
        'DELETE',
        `${productsPath}/${encodeURIComponent(name)}`,
        query
      );
      if (status === 404) return { accepted: true, issues: [] };
      if (status >= 400) return { accepted: false, issues: issuesOf(json, status) };
      return { accepted: true, issues: [] };
    }
  };
};

export type MerchantClient = ReturnType<typeof createMerchantClient>;
