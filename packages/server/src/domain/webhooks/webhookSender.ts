import { createHmac, randomBytes } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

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

// Loopback, private, shared, link-local, multicast and reserved ranges, where a webhook could
// reach the server's own network instead of the internet
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8]
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** Whether an address is in a network a webhook may not reach. */
export const isPrivateAddress = (address: string) => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped !== undefined) return blocked.check(mapped, 'ipv4');
  const family = isIP(address);
  if (family === 0) return true;
  return blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
};

/** Why the URL cannot be used for a webhook, or null. Checks only what can be told without DNS. */
export const webhookUrlProblem = (url: string, options: Omit<SendOptions, 'timeoutMs'>) => {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'The URL is not valid';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'The URL must use https';
  }
  if (options.requireHttps && parsed.protocol !== 'https:') return 'The URL must use https';
  if (parsed.username !== '' || parsed.password !== '') {
    return 'The URL must not contain a user name or password';
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!options.allowPrivateNetworks) {
    if (isIP(host) !== 0 && isPrivateAddress(host)) {
      return 'The URL points to a private network';
    }
    if (host === 'localhost' || host.endsWith('.localhost')) {
      return 'The URL points to a private network';
    }
  }
  return null;
};

class BlockedAddressError extends Error {
  constructor(host: string) {
    super(`${host} resolves to a private network address`);
  }
}

/**
 * Resolves like the default lookup, and refuses a host with an address in a private network. It
 * runs when the connection is made, so a name cannot resolve to a public address when checked and
 * a private one when used.
 */
export const guardedLookup = ((
  hostname: string,
  options: { all?: boolean } & Record<string, unknown>,
  callback: (
    error: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number
  ) => void
) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, []);
    if (addresses.length === 0 || addresses.some(entry => isPrivateAddress(entry.address))) {
      return callback(new BlockedAddressError(hostname) as NodeJS.ErrnoException, []);
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses;
    return callback(null, first!.address, first!.family);
  });
}) as unknown as typeof dnsLookup;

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
