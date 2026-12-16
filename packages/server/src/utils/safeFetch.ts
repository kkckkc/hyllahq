import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';

// Loopback, private, shared, link-local, multicast and reserved ranges, where a request made for
// a user could reach the server's own network instead of the internet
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
  // The same ranges behind a NAT64 gateway
  blocked.addSubnet(`64:ff9b::${network}`, 96 + prefix, 'ipv6');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b:1::', 48],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8]
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** Whether an address is in a network a request made for a user may not reach. */
export const isPrivateAddress = (address: string) => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped !== undefined) return blocked.check(mapped, 'ipv4');
  const family = isIP(address);
  if (family === 0) return true;
  return blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
};

/** Why the URL cannot be requested, or null. Checks only what can be told without DNS. */
export const urlProblem = (
  url: string,
  options: { allowPrivateNetworks: boolean; requireHttps?: boolean }
) => {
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
 * a private one when used. Not called for a host that is an address already; see `urlProblem`.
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

/** Why a URL could not be fetched; the message can be shown to the user who gave it. */
export class FetchError extends Error {}

export type FetchOptions = {
  allowPrivateNetworks: boolean;
  /** For the whole fetch, redirects and body included. */
  timeoutMs: number;
  maxRedirects?: number;
  signal?: AbortSignal;
};

const get = (url: URL, options: FetchOptions, signal: AbortSignal) =>
  new Promise<http.IncomingMessage>((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(
      url,
      {
        method: 'GET',
        headers: { 'user-agent': 'HyllaHQ-Assets/1', 'accept-encoding': 'identity' },
        signal,
        // A connection of its own, so none is reused that was made without the check
        agent: false,
        ...(options.allowPrivateNetworks ? {} : { lookup: guardedLookup })
      },
      resolve
    );
    request.on('error', reject);
    request.end();
  });

/** The stream, failing with a `FetchError` when the connection does. */
const failingAsFetch = (source: ReadableStream<Uint8Array>, timedOut: () => string | false) => {
  const reader = source.getReader();
  return new ReadableStream<Uint8Array>({
    pull: async controller => {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        controller.error(new FetchError(timedOut() || (error as Error).message));
      }
    },
    cancel: reason => reader.cancel(reason)
  });
};

/**
 * Gets the file at a URL given by a user. Only http and https are followed, and no address in a
 * private network is connected to, on the first request or after a redirect. The body is a
 * stream; the caller limits its size, and must read or cancel it.
 */
export const fetchFile = async (url: string, options: FetchOptions) => {
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const maxRedirects = options.maxRedirects ?? 5;
  let target = url;
  for (let redirects = 0; ; redirects++) {
    const problem = urlProblem(target, options);
    if (problem !== null) throw new FetchError(problem);
    const parsed = new URL(target);
    let response: http.IncomingMessage;
    try {
      response = await get(parsed, options, signal);
    } catch (error) {
      if (timeout.aborted) throw new FetchError(`No answer within ${options.timeoutMs} ms`);
      throw new FetchError((error as Error).message);
    }
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location !== undefined) {
      response.destroy();
      if (redirects >= maxRedirects) throw new FetchError('Too many redirects');
      target = new URL(location, parsed).href;
      continue;
    }
    if (status !== 200) {
      response.destroy();
      throw new FetchError(`The server answered ${status}`);
    }
    return {
      url: parsed,
      disposition: response.headers['content-disposition'] ?? null,
      body: failingAsFetch(
        Readable.toWeb(response) as ReadableStream<Uint8Array>,
        () => timeout.aborted && `The file was not received within ${options.timeoutMs} ms`
      )
    };
  }
};
