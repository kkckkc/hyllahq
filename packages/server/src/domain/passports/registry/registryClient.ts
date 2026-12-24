import { randomUUID } from 'node:crypto';
import type { RegistryEnvironment } from '@hyllahq/api-types/passportRegistry';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { scrubMessage } from '../../deliveries/deliveryErrors';

// The requests and answers follow the DPP Registry API integration guide and the service account
// guide of the Commission, v1.1, with OpenAPI 2.0.0. They have not been run against the registry.

const HOSTS: Record<RegistryEnvironment, { auth: string; registry: string }> = {
  acceptance: {
    auth: 'https://auth.acc.product-passport.ec.europa.eu',
    registry: 'https://reg.acc.product-passport.ec.europa.eu'
  },
  production: {
    auth: 'https://auth.product-passport.ec.europa.eu',
    registry: 'https://reg.product-passport.ec.europa.eu'
  }
};

const ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const ASSERTION_SECONDS = 60;
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
/** A longer wait is left to the next run of the job. */
const MAX_WAIT_SECONDS = 30;
const PAGE_SIZE = 100;
/** More than the pages of any submission, which has at most 100 items. */
const MAX_PAGES = 10;

/**
 * Why a request did not go through. `access`: the registry does not let the service account in;
 * `temporary`: trying again can help; `refused`: the request itself is not accepted.
 */
export class RegistryError extends Error {
  constructor(
    message: string,
    readonly kind: 'access' | 'temporary' | 'refused'
  ) {
    super(message);
    this.name = 'RegistryError';
  }
}

const text = z.string().catch('');
const messageSchema = z.object({ code: text, message: text });

const errorSchema = z.object({ message: text, code: text, subCode: text });

const acceptedSchema = z.object({
  taskId: z.string().min(1),
  estimatedPeriodCompletionTime: text
});

const taskSchema = z.object({
  status: z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'ERROR']),
  outcome: z
    .object({
      outcomeResult: text,
      outcomeMessage: messageSchema.catch({ code: '', message: '' })
    })
    .nullish()
    .catch(null)
});

const itemsSchema = z.object({
  content: z.array(
    z.object({
      outcomeMessage: messageSchema.catch({ code: '', message: '' }),
      outcomeDetails: z.array(messageSchema).catch([]),
      specificTaskItemData: z.object({
        uniqueProductIdentifier: z.string(),
        uniqueRegistrationIdentifier: z.string().nullish().catch(null)
      })
    })
  ),
  totalElements: z.number().optional()
});

const recordsSchema = z.object({
  content: z.array(
    z.object({ uniqueProductIdentifier: z.string(), uniqueRegistrationIdentifier: z.string() })
  )
});

export type RegistryTask =
  | { state: 'processing' }
  | { state: 'succeeded' }
  | { state: 'refused'; message: string }
  /** The registry could not process it, which says nothing about the passports */
  | { state: 'error' };

export type RegistryTaskItem = {
  identifier: string;
  registrationId: string | null;
  compliant: boolean;
  messages: string[];
};

const readable = ({ code, message }: { code: string; message: string }) =>
  message && code ? `${message} (${code})` : message || code;

/** The seconds of an ISO 8601 duration such as `PT1M10S`; null for one that cannot be read. */
export const durationSeconds = (duration: string) => {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.\d+)?S)?$/.exec(duration);
  if (match === null || duration === 'PT') return null;
  const [hours, minutes, seconds] = match.slice(1).map(part => Number(part ?? 0));
  return hours! * 3600 + minutes! * 60 + seconds!;
};

export type RegistryClientOptions = {
  environment: RegistryEnvironment;
  clientId: string;
  keyId: string;
  /** The private key in PEM */
  privateKey: string;
  /** Replaces the hosts of the registry, for tests. */
  url?: string | undefined;
  signal?: AbortSignal | undefined;
  sleep?: (ms: number) => Promise<unknown>;
};

export const createRegistryClient = (options: RegistryClientOptions) => {
  const { clientId, keyId, privateKey, signal } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise(done => setTimeout(done, ms)));
  const hosts =
    options.url === undefined
      ? HOSTS[options.environment]
      : { auth: `${options.url}/auth`, registry: `${options.url}/reg` };
  let token: { value: string; expires: number } | undefined;

  const fail = (message: string, kind: RegistryError['kind']) =>
    new RegistryError(scrubMessage(message, [privateKey, token?.value]), kind);

  /** Sends a request, waiting out a short throttling. */
  const send = async (url: string, init: () => RequestInit | Promise<RequestInit>) => {
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      const request = await init();
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetch(url, {
          ...request,
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        });
      } catch (error) {
        signal?.throwIfAborted();
        throw fail(
          `The EU registry could not be reached: ${(error as Error).message}`,
          'temporary'
        );
      }
      if (response.status !== 429) return response;
      const after = Number(response.headers.get('retry-after'));
      const wait = after > 0 ? after : 2 ** attempt;
      if (attempt >= MAX_ATTEMPTS || wait > MAX_WAIT_SECONDS) {
        throw fail('The EU registry has too many requests right now', 'temporary');
      }
      await sleep(wait * 1000);
    }
  };

  const accessToken = async () => {
    if (token && token.expires > Date.now()) return token.value;
    const response = await send(`${hosts.auth}/oauth2/token`, () => {
      let assertion: string;
      try {
        const now = Math.floor(Date.now() / 1000);
        assertion = jwt.sign({ iat: now, exp: now + ASSERTION_SECONDS }, privateKey, {
          algorithm: 'ES384',
          issuer: clientId,
          subject: clientId,
          audience: hosts.auth,
          // The registry takes each assertion once
          jwtid: randomUUID(),
          header: { alg: 'ES384', typ: 'client-authentication+jwt', kid: keyId }
        });
      } catch {
        throw fail('The key for the EU registry cannot be used to sign', 'access');
      }
      return {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_assertion_type: ASSERTION_TYPE,
          client_assertion: assertion,
          resource: `${hosts.auth}/resources/dpp/registry`
        }).toString()
      };
    });
    const json = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const { error } = z.object({ error: text }).catch({ error: '' }).parse(json);
      throw fail(
        `The EU registry refused the service account (${error || response.status})`,
        response.status >= 500 ? 'temporary' : 'access'
      );
    }
    const body = z
      .object({ access_token: z.string().min(1), expires_in: z.number().catch(900) })
      .safeParse(json);
    if (!body.success) throw fail('The EU registry gave no access token', 'temporary');
    token = {
      value: body.data.access_token,
      expires: Date.now() + (body.data.expires_in - 60) * 1000
    };
    return token.value;
  };

  /** The JSON of an answer that is not an error; a token that has stopped working is renewed once. */
  const request = async (url: string, init: RequestInit = {}): Promise<unknown> => {
    const authorized = async () => ({
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        accept: 'application/json',
        authorization: `Bearer ${await accessToken()}`,
        'user-agent': 'HyllaHQ'
      }
    });
    let response = await send(url, authorized);
    if (response.status === 401) {
      token = undefined;
      response = await send(url, authorized);
    }
    const json = (await response.json().catch(() => null)) as unknown;
    if (response.ok) return json;
    const { status } = response;
    const error = errorSchema.catch({ message: '', code: '', subCode: '' }).parse(json);
    const said = readable({ message: error.message, code: error.subCode || error.code });
    if (status === 401 || status === 403) {
      throw fail(`The EU registry denied access: ${said || status}`, 'access');
    }
    // A 422 is also what it answers while it cannot validate
    const unavailable = status === 422 && /unavailab/i.test(`${said} ${error.code}`);
    // A task may not be there the moment after it was accepted
    const early = status === 404 || status === 408;
    throw fail(
      `The EU registry could not take the request: ${said || status}`,
      status >= 500 || unavailable || early ? 'temporary' : 'refused'
    );
  };

  const parsed = <T>(schema: z.ZodType<T>, json: unknown): T => {
    const result = schema.safeParse(json);
    if (!result.success) {
      throw fail('The EU registry gave an answer that cannot be read', 'temporary');
    }
    return result.data;
  };

  const api = `${hosts.registry}/api/v1/dpp`;
  const taskUrl = (taskId: string) =>
    `${hosts.registry}/dashboard/api/v1/tasks/${encodeURIComponent(taskId)}`;

  return {
    /** Signs in and reads something, to tell whether the service account works. */
    check: async () => {
      await request(`${api}/product-groups`);
    },
    /** Sends a submission. The same key and body give the same task, however often they are sent. */
    submit: async (body: string, idempotencyKey: string) => {
      const accepted = parsed(
        acceptedSchema,
        await request(`${api}/submission`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
          body
        })
      );
      return {
        taskId: accepted.taskId,
        waitSeconds: durationSeconds(accepted.estimatedPeriodCompletionTime)
      };
    },
    getTask: async (taskId: string): Promise<RegistryTask> => {
      const { status, outcome } = parsed(taskSchema, await request(taskUrl(taskId)));
      if (status === 'ERROR') return { state: 'error' };
      if (status !== 'COMPLETED') return { state: 'processing' };
      if (outcome?.outcomeResult === 'SUCCEEDED') return { state: 'succeeded' };
      if (outcome?.outcomeResult === 'FAILED') {
        return { state: 'refused', message: readable(outcome.outcomeMessage) };
      }
      throw fail('The EU registry gave an answer that cannot be read', 'temporary');
    },
    /** What the registry says of each item of a completed task. */
    listTaskItems: async (taskId: string): Promise<RegistryTaskItem[]> => {
      const items: RegistryTaskItem[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const { content, totalElements } = parsed(
          itemsSchema,
          await request(`${taskUrl(taskId)}/items?page=${page}&size=${PAGE_SIZE}`)
        );
        items.push(
          ...content.map(({ outcomeMessage, outcomeDetails, specificTaskItemData: data }) => ({
            identifier: data.uniqueProductIdentifier,
            registrationId: data.uniqueRegistrationIdentifier ?? null,
            compliant: outcomeMessage.code !== 'ITEM_NON_COMPLIANT',
            messages: (outcomeDetails.length > 0 ? outcomeDetails : [outcomeMessage])
              .map(message => scrubMessage(readable(message), [token?.value]))
              .filter(message => message !== '')
          }))
        );
        if (content.length === 0 || items.length >= (totalElements ?? 0)) break;
      }
      return items;
    },
    /** The registration id of an identifier that is registered already, or null. */
    findRegistration: async (identifier: string): Promise<string | null> => {
      const query = new URLSearchParams({ uniqueProductIdentifier: identifier });
      const { content } = parsed(recordsSchema, await request(`${api}/records?${query}`));
      return (
        content.find(record => record.uniqueProductIdentifier === identifier)
          ?.uniqueRegistrationIdentifier ?? null
      );
    }
  };
};

export type RegistryClient = ReturnType<typeof createRegistryClient>;
