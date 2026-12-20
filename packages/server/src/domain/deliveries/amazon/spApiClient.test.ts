import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpApiClient } from './spApiClient';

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
});

const body = { productType: 'P', requirements: 'LISTING' as const, attributes: {} };
