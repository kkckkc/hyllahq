import { createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { guardedLookup, urlProblem } from '../../utils/safeFetch';

/** What a delivery is checked and sent with. */
export type SendOptions = {
  allowPrivateNetworks: boolean;
  requireHttps: boolean;
  timeoutMs: number;
};

export type SendResult = {
  statusCode: number | null;
  error: string | null;
  succeeded: boolean;
  durationMs: number;
};

export const SIGNATURE_HEADER = 'x-hyllahq-signature';
export const DELIVERY_HEADER = 'x-hyllahq-delivery';

/** A new signing secret. */
export const generateWebhookSecret = () => `whsec_${randomBytes(32).toString('base64url')}`;

/**
 * The signature of a body: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. Receivers
 * compute the same and compare, and refuse old timestamps so a delivery cannot be replayed.
 */
export const signWebhook = (secret: string, body: string, timestamp: number) => {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${digest}`;
};

/** Why the URL cannot be used for a webhook, or null. Checks only what can be told without DNS. */
export const webhookUrlProblem = (url: string, options: Omit<SendOptions, 'timeoutMs'>) =>
  urlProblem(url, options);

const MAX_ERROR_LENGTH = 300;

/**
 * Posts a signed body, JSON unless the content type says otherwise, and reports how it went. A
 * response in the 2xx range is a success; redirects are not followed. Never throws.
 */
export const sendWebhook = async (
  request: {
    url: string;
    secret: string;
    deliveryId: string;
    body: string;
    contentType?: string;
  },
  options: SendOptions
): Promise<SendResult> => {
  const started = performance.now();
  const done = (statusCode: number | null, error: string | null): SendResult => ({
    statusCode,
    error: error === null ? null : error.slice(0, MAX_ERROR_LENGTH),
    succeeded: statusCode !== null && statusCode >= 200 && statusCode < 300 && error === null,
    durationMs: Math.round(performance.now() - started)
  });

  const problem = webhookUrlProblem(request.url, options);
  if (problem !== null) return done(null, problem);
  const url = new URL(request.url);
  const timestamp = Math.floor(Date.now() / 1000);
  const transport = url.protocol === 'https:' ? https : http;

  return new Promise<SendResult>(resolve => {
    const outgoing = transport.request(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': request.contentType ?? 'application/json',
          'content-length': Buffer.byteLength(request.body),
          'user-agent': 'HyllaHQ-Webhooks/1',
          [DELIVERY_HEADER]: request.deliveryId,
          [SIGNATURE_HEADER]: signWebhook(request.secret, request.body, timestamp)
        },
        timeout: options.timeoutMs,
        ...(options.allowPrivateNetworks ? {} : { lookup: guardedLookup })
      },
      response => {
        // The body is not used, but must be read for the connection to finish
        response.resume();
        response.on('end', () => {
          const status = response.statusCode ?? null;
          resolve(
            done(
              status,
              status !== null && status >= 200 && status < 300
                ? null
                : `The receiver answered ${status}${response.statusMessage ? ` ${response.statusMessage}` : ''}`
            )
          );
        });
        response.on('error', error => resolve(done(response.statusCode ?? null, error.message)));
      }
    );
    outgoing.on('timeout', () => {
      outgoing.destroy(new Error(`No answer within ${options.timeoutMs} ms`));
    });
    outgoing.on('error', error => resolve(done(null, error.message)));
    outgoing.end(request.body);
  });
};
