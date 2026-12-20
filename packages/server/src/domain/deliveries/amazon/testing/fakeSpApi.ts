import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for the Selling Partner API, for tests. It follows the reference pages of Amazon,
 * not Amazon itself.
 */

type Issue = { code: string; message: string; severity: string; attributeNames: string[] };

type Call = { method: string; sku: string; body: Record<string, unknown> | null };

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
    const { pathname } = new URL(request.url!, url);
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
    if (request.headers['x-amz-access-token'] !== 'token') return answer(403, { errors: [] });
    if (pathname === '/definitions/2020-09-01/productTypes') {
      return answer(200, { productTypes: [{ name: 'LUGGAGE', displayName: 'Luggage' }] });
    }
    if (pathname === '/definitions/2020-09-01/productTypes/LUGGAGE') {
      return answer(200, { schema: { link: { resource: `${url}/schema/LUGGAGE` } } });
    }
    const match = /^\/listings\/2021-08-01\/items\/[^/]+\/([^/]+)$/.exec(pathname);
    if (!match) return answer(404, { errors: [{ code: 'NotFound', message: 'Not found' }] });
    const sku = decodeURIComponent(match[1]!);
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    calls.push({ method, sku, body });
    if (method === 'GET') {
      if (!listings.has(sku)) return answer(404, { errors: [] });
      const issues = later.get(sku) ?? [];
      return answer(200, {
        sku,
        summaries: [{ asin: `B-${sku}`, status: issues.length ? [] : ['BUYABLE'] }],
        issues
      });
    }
    const issues = refused.get(sku) ?? refused.get('*');
    if (issues && method !== 'DELETE') {
      return answer(200, { sku, status: 'INVALID', submissionId: '1', issues });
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
