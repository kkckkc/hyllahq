import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for the Selling Partner API, for tests. Requests are checked against, and answers
 * shaped as, the models Amazon publishes (github.com/amzn/selling-partner-api-models: Listings
 * Items 2021-08-01, Product Type Definitions 2020-09-01) with their sandbox examples.
 */

type Issue = {
  code: string;
  message: string;
  severity: string;
  attributeNames: string[];
  categories?: string[];
};

/** The locales the definitions can be asked for in. */
const LOCALES = new Set(
  (
    'DEFAULT ar ar_AE de de_DE en en_AE en_AU en_CA en_GB en_IN en_SG en_US es es_ES es_MX es_US ' +
    'fr fr_CA fr_FR it it_IT ja ja_JP nl nl_NL pl pl_PL pt pt_BR pt_PT sv sv_SE tr tr_TR zh ' +
    'zh_CN zh_TW'
  ).split(' ')
);

const errorBody = (code: string, message: string, details = '') => ({
  errors: [{ code, message, details }]
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What is wrong with the body of a submission, if anything. */
const bodyProblem = (method: string, body: Record<string, unknown> | null) => {
  if (typeof body?.['productType'] !== 'string') return 'productType is required';
  if (method === 'PUT') return isObject(body['attributes']) ? null : 'attributes is required';
  const patches = body['patches'];
  if (!Array.isArray(patches) || patches.length === 0) return 'patches is required';
  return patches.every(
    patch =>
      isObject(patch) &&
      ['add', 'replace', 'merge', 'delete'].includes(String(patch['op'])) &&
      /^\/attributes\/[^/]+$/.test(String(patch['path'])) &&
      (patch['value'] === undefined ||
        (Array.isArray(patch['value']) && patch['value'].every(isObject)))
  )
    ? null
    : 'patches are not valid';
};

type Call = {
  method: string;
  mode: string | null;
  sku: string;
  body: Record<string, unknown> | null;
};

const selected = (value: Record<string, unknown>) => ({
  type: 'array',
  items: {
    type: 'object',
    properties: { value, marketplace_id: { type: 'string' }, language_tag: { type: 'string' } },
    required: ['value']
  }
});

export const LUGGAGE_SCHEMA = {
  $schema: 'https://schemas.amazon.com/selling-partners/definitions/product-types/meta-schema/v1',
  type: 'object',
  required: ['item_name'],
  properties: {
    item_name: { title: 'Item Name', ...selected({ type: 'string', maxLength: 40 }) },
    color: { title: 'Color', ...selected({ type: 'string' }) },
    item_weight: {
      title: 'Item Weight',
      type: 'array',
      items: {
        type: 'object',
        properties: {
          value: { type: 'number' },
          unit: { type: 'string', enum: ['kilograms', 'grams'] },
          marketplace_id: { type: 'string' }
        }
      }
    },
    variation_theme: {
      type: 'array',
      items: { type: 'object', properties: { name: { type: 'string', enum: ['COLOR'] } } }
    },
    recommended_browse_nodes: selected({ type: 'string' }),
    purchasable_offer: { type: 'array' },
    fulfillment_availability: { type: 'array' }
  }
};

const read = (request: IncomingMessage) =>
  new Promise<string>(resolve => {
    let body = '';
    request.on('data', chunk => (body += chunk));
    request.on('end', () => resolve(body));
  });

export const startFakeSpApi = async (port = 0) => {
  const listings = new Map<string, Record<string, unknown>>();
  const calls: Call[] = [];
  /** Issues that refuse the next submissions of a SKU; `*` refuses every SKU. */
  const refused = new Map<string, Issue[]>();
  /** Issues found after a submission was accepted, which only asking about it shows. */
  const later = new Map<string, Issue[]>();
  let url = '';

  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, url);
    const method = request.method!;
    const text = await read(request);
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (pathname === '/auth/o2/token') {
      return new URLSearchParams(text).get('refresh_token') === 'refresh'
        ? answer(200, { access_token: 'token', expires_in: 3600 })
        : answer(400, { error: 'invalid_grant' });
    }
    if (pathname === '/schema/LUGGAGE') return answer(200, LUGGAGE_SCHEMA);
    if (request.headers['x-amz-access-token'] !== 'token') {
      return answer(
        403,
        errorBody('Unauthorized', 'Access to requested resource is denied.', 'The token is invalid')
      );
    }
    const marketplaceIds = searchParams.get('marketplaceIds')?.split(',').filter(Boolean) ?? [];
    if (marketplaceIds.length === 0) {
      return answer(400, errorBody('InvalidInput', 'Invalid input', 'marketplaceIds is required'));
    }
    const locale = searchParams.get('locale');
    if (locale !== null && !LOCALES.has(locale)) {
      return answer(400, errorBody('InvalidInput', 'Invalid input', `locale ${locale}`));
    }
    if (pathname === '/definitions/2020-09-01/productTypes') {
      return answer(200, {
        productTypes: [{ name: 'LUGGAGE', displayName: 'Luggage', marketplaceIds }],
        productTypeVersion: 'UHqSqmb4FNUk='
      });
    }
    if (pathname === '/definitions/2020-09-01/productTypes/LUGGAGE') {
      return answer(200, {
        schema: {
          link: { resource: `${url}/schema/LUGGAGE`, verb: 'GET' },
          checksum: 'c7af9479ca7261645cea9db56c5f720d'
        },
        requirements: 'LISTING',
        requirementsEnforced: 'ENFORCED',
        propertyGroups: {},
        locale: locale ?? 'DEFAULT',
        marketplaceIds,
        productType: 'LUGGAGE',
        displayName: 'Luggage',
        productTypeVersion: { version: 'UHqSqmb4FNUk=', latest: true, releaseCandidate: false }
      });
    }
    const match = /^\/listings\/2021-08-01\/items\/[^/]+\/([^/]+)$/.exec(pathname);
    if (!match) return answer(404, errorBody('NOT_FOUND', 'Not found'));
    const sku = decodeURIComponent(match[1]!);
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    const mode = searchParams.get('mode');
    calls.push({ method, mode, sku, body });
    if (method === 'GET') {
      if (!listings.has(sku)) return answer(404, errorBody('NOT_FOUND', `SKU '${sku}' not found`));
      const issues = later.get(sku) ?? [];
      return answer(200, {
        sku,
        summaries: marketplaceIds.map(marketplaceId => ({
          marketplaceId,
          asin: `B-${sku}`,
          productType: 'LUGGAGE',
          conditionType: 'new_new',
          status: issues.length ? [] : ['BUYABLE'],
          createdDate: '2021-02-01T00:00:00Z',
          lastUpdatedDate: '2021-03-01T00:00:00Z'
        })),
        issues: issues.map(issue => ({ categories: ['LISTING'], ...issue, marketplaceIds }))
      });
    }
    if (method === 'PUT' || method === 'PATCH') {
      const problem = bodyProblem(method, body);
      if (problem !== null) {
        return answer(400, errorBody('InvalidInput', 'Invalid input', problem));
      }
    }
    const issues = refused.get(sku) ?? refused.get('*');
    if (issues && method !== 'DELETE') {
      return answer(200, { sku, status: 'INVALID', submissionId: '1', issues });
    }
    if (mode === 'VALIDATION_PREVIEW') {
      const identifiers = marketplaceIds.map(marketplaceId => ({
        marketplaceId,
        asin: `B-${sku}`
      }));
      return answer(200, { sku, status: 'VALID', submissionId: '1', identifiers, issues: [] });
    }
    if (method === 'PUT') listings.set(sku, body!['attributes'] as Record<string, unknown>);
    if (method === 'PATCH') {
      for (const patch of body!['patches'] as { path: string; value: unknown }[]) {
        listings.get(sku)![patch.path.split('/').at(-1)!] = patch.value;
      }
    }
    if (method === 'DELETE') listings.delete(sku);
    return answer(200, { sku, status: 'ACCEPTED', submissionId: '1', issues: [] });
  });

  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    listings,
    calls,
    refused,
    later,
    close: () => new Promise(resolve => server.close(resolve))
  };
};
