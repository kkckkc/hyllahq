import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpApiClient, type SpApiExchange } from './spApiClient';

const settings = { marketplace_id: 'ATVPDKIKX0DER', seller_id: 'S', client_id: 'c' };
const secret = JSON.stringify({ client_secret: 'top-secret', refresh_token: 'refresh' });

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const client = (...answers: Response[]) => {
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/auth/o2/token') ? json(200, { access_token: 'token' }) : answers.shift()!
  );
  vi.stubGlobal('fetch', fetch);
  const sleep = vi.fn(async () => {});
  return { api: createSpApiClient({ settings, secret, sleep }), fetch, sleep };
};

afterEach(() => vi.unstubAllGlobals());

describe('SP-API client', () => {
  it('waits out throttling, for as long as Amazon says', async () => {
    const { api, sleep } = client(
      json(429, {}, { 'retry-after': '2' }),
      json(200, { status: 'ACCEPTED' })
    );
    expect(await api.putListing('a/b', body)).toEqual({ accepted: true, issues: [] });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('calls the host of the region, with the SKU escaped', async () => {
    const { api, fetch } = client(json(200, { status: 'ACCEPTED' }));
    await api.putListing('a/b', body);
    expect(fetch.mock.calls.at(-1)![0]).toContain(
      'https://sellingpartnerapi-na.amazon.com/listings/2021-08-01/items/S/a%2Fb?'
    );
  });

  it('asks the sandbox with a token from the usual place', async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith('/auth/o2/token')
        ? json(200, { access_token: 'token' })
        : json(200, { status: 'ACCEPTED' })
    );
    vi.stubGlobal('fetch', fetch);
    const seen: SpApiExchange[] = [];
    const onResponse = (exchange: SpApiExchange) => void seen.push(exchange);
    const api = createSpApiClient({ settings, secret, sandbox: true, onResponse });
    await api.putListing('a', body);
    expect(fetch.mock.calls.map(([url]) => new URL(url).host)).toEqual([
      'api.amazon.com',
      'sandbox.sellingpartnerapi-na.amazon.com'
    ]);
    expect(seen).toEqual([
      {
        method: 'PUT',
        path: '/listings/2021-08-01/items/S/a',
        status: 200,
        headers: {},
        json: { status: 'ACCEPTED' }
      }
    ]);
  });

  it('previews a listing without submitting it', async () => {
    const { api, fetch } = client(
      json(200, {
        status: 'VALID',
        identifiers: [{ marketplaceId: 'ATVPDKIKX0DER', asin: 'B07N4M94X4' }],
        issues: []
      }),
      json(200, {
        status: 'INVALID',
        identifiers: [],
        issues: [
          {
            code: '90220',
            message: "'condition_type' is required but not supplied.",
            severity: 'ERROR',
            attributeNames: ['condition_type']
          }
        ]
      })
    );
    expect(await api.previewListing('a', body)).toEqual({
      valid: true,
      asin: 'B07N4M94X4',
      issues: []
    });
    const query = new URL(fetch.mock.calls.at(-1)![0]).searchParams;
    expect(query.get('mode')).toBe('VALIDATION_PREVIEW');
    expect(query.get('includedData')).toBe('identifiers,issues');
    expect(await api.previewListing('a', body)).toMatchObject({
      valid: false,
      asin: null,
      issues: [{ code: '90220', attributes: ['condition_type'] }]
    });
  });

  it('reads only what concerns its marketplace', async () => {
    const issue = { message: 'No', severity: 'ERROR' };
    const { api } = client(
      json(200, {
        summaries: [
          { marketplaceId: 'A2EUQ1WTGCTBG2', asin: 'B-CA', status: [] },
          { marketplaceId: 'ATVPDKIKX0DER', asin: 'B-US', status: ['BUYABLE'] }
        ],
        issues: [
          { ...issue, code: '1', marketplaceIds: ['A2EUQ1WTGCTBG2'] },
          { ...issue, code: '2', marketplaceIds: ['ATVPDKIKX0DER', 'A2EUQ1WTGCTBG2'] },
          { ...issue, code: '3' }
        ]
      })
    );
    const state = await api.getListing('a');
    expect(state).toMatchObject({ asin: 'B-US', buyable: true });
    expect(state!.issues.map(item => item.code)).toEqual(['2', '3']);
  });

  it('asks for product types in a locale Amazon has', async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith('/auth/o2/token')
        ? json(200, { access_token: 'token' })
        : json(200, { schema: { link: { resource: 'https://schema-url', verb: 'GET' } } })
    );
    vi.stubGlobal('fetch', fetch);
    const belgium = { ...settings, marketplace_id: 'AMEN7PMS3EDWL' };
    const api = createSpApiClient({ settings: belgium, secret });
    expect(await api.getProductTypeLink('LUGGAGE')).toBe('https://schema-url');
    expect(new URL(fetch.mock.calls.at(-1)![0]).searchParams.get('locale')).toBe('fr_FR');
  });

  it('gives up for good when access is denied, and for now when Amazon fails', async () => {
    await expect(client(json(403, {})).api.putListing('a', body)).rejects.toMatchObject({
      permanent: true
    });
    await expect(client(json(503, {})).api.putListing('a', body)).rejects.toMatchObject({
      permanent: false
    });
  });

  it('refuses the item when Amazon cannot take the request', async () => {
    const { api } = client(json(400, { errors: [{ code: 'InvalidInput', message: 'No' }] }));
    expect(await api.putListing('a', body)).toEqual({
      accepted: false,
      issues: [{ severity: 'ERROR', code: 'InvalidInput', message: 'No', attributes: [] }]
    });
  });

  it('adds the details of an error to its message', async () => {
    const { api } = client(
      json(400, {
        errors: [
          { code: 'A', message: 'Invalid input', details: 'Invalid input' },
          { code: 'B', message: 'Invalid input', details: 'locale fr_BE' }
        ]
      })
    );
    const { issues } = await api.putListing('a', body);
    expect(issues.map(issue => issue.message)).toEqual([
      'Invalid input',
      'Invalid input: locale fr_BE'
    ]);
  });
});

const body = { productType: 'P', requirements: 'LISTING' as const, attributes: {} };
