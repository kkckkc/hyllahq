import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';

/**
 * A stand-in for the Merchant API and the token endpoint of Google, for tests. It follows the
 * reference pages of Google, not Google itself.
 */

type Violation = { field: string; description: string };

type Call = { method: string; offerId: string; body: Record<string, unknown> | null };

export const SERVICE_ACCOUNT = 'delivery@hyllahq.iam.gserviceaccount.com';

const read = (request: IncomingMessage) =>
  new Promise<string>(resolve => {
    let text = '';
    request.on('data', chunk => (text += chunk));
    request.on('end', () => resolve(text));
  });

export const startFakeMerchantApi = async () => {
  /** The products put in, by the name they have: language, label and offer id. */
  const products = new Map<string, Record<string, unknown>>();
  const calls: Call[] = [];
  /** What refuses the next submissions of an offer id; `*` refuses every product. */
  const refused = new Map<string, Violation[]>();
  let tokens = 0;
  let url = '';

  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, url);
    const method = request.method!;
    const text = await read(request);
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (pathname === '/token') {
      const claims = jwt.decode(new URLSearchParams(text).get('assertion') ?? '') as {
        iss?: string;
        scope?: string;
      } | null;
      if (claims?.iss !== SERVICE_ACCOUNT) return answer(400, { error: 'invalid_grant' });
      tokens++;
      return answer(200, { access_token: 'token', expires_in: 3600 });
    }
    if (request.headers['authorization'] !== 'Bearer token') {
      return answer(403, { error: { code: 403, message: 'Denied' } });
    }
    if (!searchParams.get('dataSource')?.startsWith('accounts/42/dataSources/')) {
      return answer(400, { error: { code: 400, message: 'The data source is required' } });
    }
    const insert = /^\/products\/v1\/accounts\/42\/productInputs:insert$/.exec(pathname);
    const remove = /^\/products\/v1\/accounts\/42\/productInputs\/([^/]+)$/.exec(pathname);
    if (method === 'POST' && insert) {
      const body = JSON.parse(text) as {
        offerId: string;
        contentLanguage: string;
        feedLabel: string;
      };
      calls.push({ method, offerId: body.offerId, body });
      const violations = refused.get(body.offerId) ?? refused.get('*');
      if (violations) {
        return answer(400, {
          error: {
            code: 400,
            message: 'Invalid product',
            status: 'INVALID_ARGUMENT',
            details: [
              { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: violations }
            ]
          }
        });
      }
      products.set([body.contentLanguage, body.feedLabel, body.offerId].join('~'), body);
      return answer(200, { name: `accounts/42/productInputs/${body.offerId}` });
    }
    if (method === 'DELETE' && remove) {
      const name = decodeURIComponent(remove[1]!);
      calls.push({ method, offerId: name.split('~').at(-1)!, body: null });
      if (!products.delete(name))
        return answer(404, { error: { code: 404, message: 'Not found' } });
      return answer(200, {});
    }
    return answer(404, { error: { code: 404, message: 'Not found' } });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    products,
    calls,
    refused,
    tokens: () => tokens,
    close: () => new Promise<void>(resolve => server.close(() => resolve()))
  };
};
