import http from 'node:http';
import https from 'node:https';
import { guardedLookup, urlProblem } from '../../../utils/safeFetch';
import {
  type GuestFetchRequest,
  type GuestFetchResponse,
  HostFetchFailed,
  HostFetchRefused
} from './protocol';

export type HostFetchPolicy = {
  /** Hosts of the installation; a request to any other is refused. */
  approvedHosts: readonly string[];
  /** Sent as a bearer token; the guest never sees it. */
  credential: string | null;
  /** Also allows http and loopback; for development and tests. */
  allowPrivateNetworks: boolean;
  timeoutMs: number;
  maxResponseBytes: number;
  maxRequestBytes: number;
  signal?: AbortSignal;
};

// Set by the host only
const reservedHeaders = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'host',
  'content-length',
  'connection',
  'transfer-encoding'
]);

/** Whether the host is one of the approved, by name; a leading `*.` approves subdomains. */
export const isApprovedHost = (host: string, approved: readonly string[]) =>
  approved.some(entry => {
    const allowed = entry.toLowerCase();
    return allowed.startsWith('*.')
      ? host.endsWith(allowed.slice(1)) && host.length > allowed.length - 1
      : host === allowed;
  });

/** The request as the host makes it, after the checks that apply to every request of a guest. */
type CheckedRequest = {
  url: URL;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body: Buffer | undefined;
};

const checkRequest = (
  request: GuestFetchRequest,
  policy: Pick<HostFetchPolicy, 'approvedHosts' | 'credential' | 'allowPrivateNetworks'> &
    Pick<HostFetchPolicy, 'maxRequestBytes'>,
  accept: string
): CheckedRequest => {
  const problem = urlProblem(request.url, {
    allowPrivateNetworks: policy.allowPrivateNetworks,
    requireHttps: !policy.allowPrivateNetworks
  });
  if (problem !== null) throw new HostFetchRefused(problem);
  const url = new URL(request.url);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!isApprovedHost(host, policy.approvedHosts)) {
    throw new HostFetchRefused(`The host '${host}' is not approved for this connector`);
  }
  const method = request.method ?? 'GET';
  if (method !== 'GET' && method !== 'POST') {
    throw new HostFetchRefused(`The method '${String(method)}' is not allowed`);
  }
  const body = request.body === undefined ? undefined : Buffer.from(request.body);
  if (body && body.length > policy.maxRequestBytes) {
    throw new HostFetchRefused('The request is too large');
  }
  const headers: Record<string, string> = {
    accept,
    'accept-encoding': 'identity'
  };
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    if (typeof value === 'string' && !reservedHeaders.has(name.toLowerCase())) {
      headers[name.toLowerCase()] = value;
    }
  }
  if (policy.credential !== null) headers['authorization'] = `Bearer ${policy.credential}`;
  if (body) headers['content-length'] = String(body.length);
  return { url, method, headers, body };
};

/**
 * Makes the requests of a guest: only to approved hosts, never into private networks, with the
 * credentials of the installation, without following redirects (which could leave the approved
 * hosts with the credential), and within the size and time limits.
 */
export const hostFetch = async (
  request: GuestFetchRequest,
  policy: HostFetchPolicy
): Promise<GuestFetchResponse> => {
  const { url, method, headers, body } = checkRequest(request, policy, 'application/json');

  const timeout = AbortSignal.timeout(policy.timeoutMs);
  const signal = policy.signal ? AbortSignal.any([policy.signal, timeout]) : timeout;
  return new Promise<GuestFetchResponse>((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const outgoing = transport.request(
      url,
      {
        method,
        headers,
        signal,
        // A connection of its own, so none is reused that was made without the check
        agent: false,
        ...(policy.allowPrivateNetworks ? {} : { lookup: guardedLookup })
      },
      response => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > policy.maxResponseBytes) {
            response.destroy();
            reject(new HostFetchRefused('The response is too large'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', error => reject(new HostFetchFailed(error.message)));
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: Object.fromEntries(
              Object.entries(response.headers).flatMap(([name, value]) =>
                typeof value === 'string' ? [[name, value]] : []
              )
            ),
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    outgoing.on('error', error => {
      reject(
        timeout.aborted
          ? new HostFetchFailed(`No answer within ${policy.timeoutMs} ms`)
          : new HostFetchFailed(error.message)
      );
    });
    outgoing.end(body);
  });
};

/** What the guest asks the host to download: a file too large to pass through the guest. */
export type DownloadPolicy = {
  approvedHosts: readonly string[];
  credential: string | null;
  allowPrivateNetworks: boolean;
  /** The whole download, not only the wait for the first byte */
  timeoutMs: number;
  /** More than this and the stream fails */
  maxBytes: number;
  signal?: AbortSignal;
};

/** A download that failed with the status of the answer; the caller maps it. */
export class DownloadFailed extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message);
  }
}

/**
 * Downloads a file for a guest as a stream: under the same checks as `hostFetch` (approved hosts,
 * no private networks, the credential set by the host, no redirects) but not buffered. The stream
 * fails when it exceeds `maxBytes` or `timeoutMs`, and ends the request when it is cancelled.
 */
export const hostDownload = async (
  request: Pick<GuestFetchRequest, 'url' | 'headers'>,
  policy: DownloadPolicy
): Promise<ReadableStream<Uint8Array>> => {
  const { url, headers } = checkRequest(
    { ...request, method: 'GET' },
    { ...policy, maxRequestBytes: 0 },
    '*/*'
  );
  const timeout = AbortSignal.timeout(policy.timeoutMs);
  const abort = new AbortController();
  const signal = AbortSignal.any([
    abort.signal,
    timeout,
    ...(policy.signal ? [policy.signal] : [])
  ]);
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const outgoing = transport.request(
      url,
      {
        method: 'GET',
        headers,
        signal,
        agent: false,
        ...(policy.allowPrivateNetworks ? {} : { lookup: guardedLookup })
      },
      response => {
        const status = response.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          response.destroy();
          reject(new DownloadFailed(`The download answered with status ${status}`, status));
          return;
        }
        let size = 0;
        resolve(
          new ReadableStream<Uint8Array>({
            start: controller => {
              let finished = false;
              const finish = (error?: Error) => {
                if (finished) return;
                finished = true;
                if (error) controller.error(error);
                else controller.close();
              };
              response.on('data', (chunk: Buffer) => {
                if (finished) return;
                size += chunk.length;
                if (size > policy.maxBytes) {
                  finish(new HostFetchRefused('The file is too large'));
                  response.destroy();
                  return;
                }
                controller.enqueue(new Uint8Array(chunk));
                // Reads no faster than the consumer
                if (controller.desiredSize !== null && controller.desiredSize <= 0)
                  response.pause();
              });
              response.on('end', () => finish());
              response.on('error', error =>
                finish(
                  timeout.aborted
                    ? new HostFetchFailed(`The download took longer than ${policy.timeoutMs} ms`)
                    : new HostFetchFailed(error.message)
                )
              );
              response.on('close', () => {
                if (!response.complete) {
                  finish(
                    timeout.aborted
                      ? new HostFetchFailed(`The download took longer than ${policy.timeoutMs} ms`)
                      : new HostFetchFailed('The download was interrupted')
                  );
                }
              });
            },
            pull: () => {
              response.resume();
            },
            cancel: () => {
              abort.abort();
              response.destroy();
            }
          })
        );
      }
    );
    outgoing.on('error', error => {
      reject(
        timeout.aborted
          ? new HostFetchFailed(`No answer within ${policy.timeoutMs} ms`)
          : new HostFetchFailed(error.message)
      );
    });
    outgoing.end();
  });
};
