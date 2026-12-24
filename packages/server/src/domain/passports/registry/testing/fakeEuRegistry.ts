import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';

/**
 * A stand-in for the EU registry of product passports, for tests. It follows the integration and
 * service account guides of the Commission (v1.1) and OpenAPI 2.0.0, not the registry itself.
 */

export const FAKE_CLIENT_ID = 'service-account-1';

type Submission = {
  productSubGroup: string;
  submissionItems: { uniqueProductIdentifier: string }[];
};
type Task = {
  body: Submission;
  text: string;
  status: 'PENDING' | 'COMPLETED' | 'ERROR';
  looks: number;
};
type Message = { code: string; message: string };

const read = (request: IncomingMessage) =>
  new Promise<string>(resolve => {
    let text = '';
    request.on('data', chunk => (text += chunk));
    request.on('end', () => resolve(text));
  });

export const startFakeEuRegistry = async (port = 0) => {
  /** The public keys added to the service account, by id. */
  const keys = new Map<string, string>();
  /** The registration id of each registered identifier. */
  const registered = new Map<string, string>();
  /** What is wrong with an identifier. */
  const refused = new Map<string, Message>();
  const tasks = new Map<string, Task>();
  const byKey = new Map<string, string>();
  /** The submissions that arrived, retries included. */
  const submissions: { key: string; identifiers: string[]; group: string }[] = [];
  const behavior = {
    /** How often a task is still pending when looked at */
    pendingLooks: 0,
    /** How many of the next tasks end in a technical error */
    errors: 0,
    /** Whether a task that ends in an error registers its items all the same */
    registersOnError: false,
    /** How many of the next submissions are taken without an answer */
    lostAnswers: 0,
    /** Refuses the service account */
    denied: false,
    /** An answer to the next submission instead of taking it */
    refuse: null as { status: number; body: unknown } | null,
    /** Seconds to wait, answered to the next request as too many requests */
    throttle: null as number | null
  };
  const usedAssertions = new Set<string>();
  let tokens = 0;
  let url = '';

  const register = (identifiers: readonly string[]) => {
    for (const identifier of identifiers) {
      if (!registered.has(identifier)) {
        const number = String(registered.size + 2)
          .padStart(4, 'A')
          .replace(/[01089]/g, 'B');
        registered.set(identifier, `URI-AAAA-AAAA-AAAA-AAAA-${number}-A`);
      }
    }
  };

  const signIn = (form: URLSearchParams) => {
    const assertion = form.get('client_assertion') ?? '';
    const header = jwt.decode(assertion, { complete: true })?.header;
    const publicKey = keys.get(header?.kid ?? '');
    if (
      behavior.denied ||
      publicKey === undefined ||
      header?.typ !== 'client-authentication+jwt' ||
      form.get('grant_type') !== 'client_credentials' ||
      form.get('client_id') !== FAKE_CLIENT_ID ||
      form.get('resource') !== `${url}/auth/resources/dpp/registry`
    ) {
      return false;
    }
    try {
      const claims = jwt.verify(assertion, publicKey, {
        algorithms: ['ES384'],
        audience: `${url}/auth`,
        issuer: FAKE_CLIENT_ID,
        subject: FAKE_CLIENT_ID
      }) as { jti?: string; iat: number; exp: number };
      if (!claims.jti || usedAssertions.has(claims.jti) || claims.exp - claims.iat > 120) {
        return false;
      }
      usedAssertions.add(claims.jti);
      return true;
    } catch {
      return false;
    }
  };

  const finish = (task: Task) => {
    const identifiers = task.body.submissionItems.map(item => item.uniqueProductIdentifier);
    if (behavior.errors > 0) {
      behavior.errors--;
      if (behavior.registersOnError) register(identifiers);
      task.status = 'ERROR';
      return;
    }
    // All or nothing
    if (!identifiers.some(identifier => refused.has(identifier))) register(identifiers);
    task.status = 'COMPLETED';
  };

  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, url);
    const text = await read(request);
    const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify(body));
    };
    if (behavior.throttle !== null) {
      const wait = String(behavior.throttle);
      behavior.throttle = null;
      return answer(429, { message: 'Too many requests' }, { 'retry-after': wait });
    }
    if (pathname === '/auth/oauth2/token') {
      if (!signIn(new URLSearchParams(text))) return answer(401, { error: 'invalid_client' });
      tokens++;
      return answer(200, {
        access_token: `token-${tokens}`,
        token_type: 'Bearer',
        expires_in: 900
      });
    }
    if (request.headers.authorization !== `Bearer token-${tokens}`) {
      return answer(401, { message: 'Unauthorized', code: 'UNAUTHORIZED' });
    }
    if (behavior.denied) {
      return answer(403, { message: 'The organisation is not eligible', code: 'FORBIDDEN' });
    }
    if (pathname === '/reg/api/v1/dpp/product-groups') return answer(200, []);
    if (pathname === '/reg/api/v1/dpp/submission' && request.method === 'POST') {
      const key = String(request.headers['idempotency-key'] ?? '');
      const body = JSON.parse(text) as Submission;
      submissions.push({
        key,
        identifiers: body.submissionItems.map(item => item.uniqueProductIdentifier),
        group: body.productSubGroup
      });
      if (behavior.refuse !== null) {
        const { status, body: refusal } = behavior.refuse;
        behavior.refuse = null;
        return answer(status, refusal);
      }
      const known = byKey.get(key);
      if (known !== undefined && tasks.get(known)?.text !== text) {
        return answer(409, {
          message: 'The key was used for another request',
          code: 'CONFLICT',
          subCode: 'CONFLICT_IDEMPOTENCY_KEY_ALREADY_USED'
        });
      }
      const taskId = known ?? `task_${tasks.size + 1}`;
      if (known === undefined) {
        tasks.set(taskId, { body, text, status: 'PENDING', looks: 0 });
        byKey.set(key, taskId);
      }
      if (behavior.lostAnswers > 0) {
        behavior.lostAnswers--;
        return response.destroy();
      }
      return answer(202, {
        taskId,
        taskType: 'DPP_REGISTRATION',
        estimatedPeriodCompletionTime: 'PT2S'
      });
    }
    if (pathname === '/reg/api/v1/dpp/records') {
      const identifier = searchParams.get('uniqueProductIdentifier') ?? '';
      const id = registered.get(identifier);
      return answer(200, {
        content:
          id === undefined
            ? []
            : [{ uniqueProductIdentifier: identifier, uniqueRegistrationIdentifier: id }]
      });
    }
    const match = /^\/reg\/dashboard\/api\/v1\/tasks\/([^/]+)(\/items)?$/.exec(pathname);
    const task = tasks.get(match?.[1] ?? '');
    if (task === undefined) return answer(404, { message: 'Not found', code: 'NOT_FOUND' });
    if (match![2] === undefined) {
      if (task.status === 'PENDING' && task.looks++ >= behavior.pendingLooks) finish(task);
      const failed = task.body.submissionItems.some(item =>
        refused.has(item.uniqueProductIdentifier)
      );
      return answer(200, {
        taskId: match![1],
        status: task.status,
        ...(task.status === 'COMPLETED'
          ? {
              outcome: failed
                ? {
                    outcomeResult: 'FAILED',
                    outcomeMessage: {
                      code: 'REJECTED',
                      message: 'DPP submission contains non-compliant items'
                    }
                  }
                : { outcomeResult: 'SUCCEEDED', outcomeMessage: { code: 'OK', message: '' } }
            }
          : {})
      });
    }
    const page = Number(searchParams.get('page'));
    // Smaller pages than are asked for, so that they are followed
    const size = Math.min(Number(searchParams.get('size')), 2);
    return answer(200, {
      content: task.body.submissionItems
        .slice(page * size, (page + 1) * size)
        .map(({ uniqueProductIdentifier }) => {
          const problem = refused.get(uniqueProductIdentifier);
          return {
            outcomeMessage: problem
              ? { code: 'ITEM_NON_COMPLIANT', message: 'Not compliant' }
              : { code: 'ITEM_COMPLIANT', message: 'Item passed validation' },
            outcomeDetails: problem ? [problem] : [],
            specificTaskItemData: {
              uniqueProductIdentifier,
              uniqueRegistrationIdentifier: registered.get(uniqueProductIdentifier)
            }
          };
        }),
      page,
      size,
      totalElements: task.body.submissionItems.length
    });
  });

  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    keys,
    registered,
    refused,
    submissions,
    behavior,
    tokens: () => tokens,
    close: () => new Promise<void>(resolve => server.close(() => resolve()))
  };
};
