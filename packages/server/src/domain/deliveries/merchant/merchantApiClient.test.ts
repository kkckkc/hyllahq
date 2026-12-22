import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMerchantClient } from './merchantApiClient';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});
const settings = { merchant_id: '42', data_source: 'accounts/42/dataSources/7' };
const secret = JSON.stringify({ client_email: 'svc@example.com', private_key: privateKey });
const product = {
  offerId: 'a/b',
  contentLanguage: 'sv',
  feedLabel: 'SE',
  productAttributes: { title: 'x' }
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const client = (...answers: Response[]) => {
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/token')
      ? json(200, { access_token: 'token', expires_in: 3600 })
      : answers.shift()!
  );
  vi.stubGlobal('fetch', fetch);
  const sleep = vi.fn(async () => {});
  return { api: createMerchantClient({ settings, secret, sleep }), fetch, sleep };
};

afterEach(() => vi.unstubAllGlobals());

describe('Merchant API client', () => {
  it('signs in once with the service account and puts the product in the data source', async () => {
    const { api, fetch } = client(json(200, {}), json(200, {}));
    expect(await api.insertProduct(product)).toEqual({ accepted: true, issues: [] });
    await api.insertProduct(product);
    const urls = fetch.mock.calls.map(call => call[0]);
    expect(urls.filter(url => url.endsWith('/token'))).toHaveLength(1);
    expect(urls[1]).toBe(
      'https://merchantapi.googleapis.com/products/v1/accounts/42/productInputs:insert?dataSource=accounts%2F42%2FdataSources%2F7'
    );
  });

  it('reports what Google refuses on the fields it names', async () => {
    const { api } = client(
      json(400, {
        error: {
          message: 'Invalid',
          details: [
            {
              fieldViolations: [
                { field: 'productAttributes.title', description: 'Too long' },
                { field: '', description: 'Odd' }
              ]
            }
          ]
        }
      }),
      json(400, { error: { message: 'Bad data source' } }),
      json(400, 'not json')
    );
    expect(await api.insertProduct(product)).toEqual({
      accepted: false,
      issues: [
        { field: 'productAttributes.title', message: 'Too long' },
        { field: null, message: 'Odd' }
      ]
    });
    expect((await api.insertProduct(product)).issues).toEqual([
      { field: null, message: 'Bad data source' }
    ]);
    expect((await api.insertProduct(product)).issues).toEqual([
      { field: null, message: 'Google refused it (400)' }
    ]);
  });

  it('waits out throttling, for as long as Google says', async () => {
    const { api, sleep } = client(json(429, {}, { 'retry-after': '2' }), json(200, {}));
    expect((await api.insertProduct(product)).accepted).toBe(true);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('gives up for good when access is denied, and for now when Google fails', async () => {
    await expect(client(json(403, {})).api.insertProduct(product)).rejects.toMatchObject({
      permanent: true
    });
    await expect(client(json(503, {})).api.insertProduct(product)).rejects.toMatchObject({
      permanent: false
    });
  });

  it('counts a product that is gone as deleted, and names it by language, label and id', async () => {
    const { api, fetch } = client(json(404, {}), json(200, {}));
    expect(await api.deleteProduct(product)).toEqual({ accepted: true, issues: [] });
    expect((await api.deleteProduct(product)).accepted).toBe(true);
    expect(fetch.mock.calls[1]![0]).toContain('/productInputs/sv~SE~a%2Fb?');
  });

  it('refuses a credential it cannot read, and keeps the key out of errors', async () => {
    expect(() => createMerchantClient({ settings, secret: '{"client_email":"x"}' })).toThrowError(
      'The stored credential cannot be read'
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error(`failed with ${privateKey}`);
      })
    );
    const error = await createMerchantClient({ settings, secret })
      .insertProduct(product)
      .catch((caught: Error) => caught);
    expect((error as Error).message).not.toContain('PRIVATE KEY');
  });
});
