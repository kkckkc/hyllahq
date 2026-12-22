import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DownloadPolicy, DownloadFailed, hostDownload } from './hostFetch';
import { HostFetchRefused } from './protocol';

let server: http.Server;
let origin: string;
let seen: http.IncomingHttpHeaders = {};

beforeAll(async () => {
  server = http.createServer((request, response) => {
    seen = request.headers;
    if (request.url === '/file') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(Buffer.alloc(1000, 7));
    } else if (request.url === '/redirect') {
      response.writeHead(302, { location: 'http://127.0.0.1:1/' });
      response.end();
    } else if (request.url === '/slow') {
      response.writeHead(200);
      response.write('a');
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const policy = (overrides: Partial<DownloadPolicy> = {}): DownloadPolicy => ({
  approvedHosts: ['127.0.0.1'],
  credential: null,
  allowPrivateNetworks: true,
  timeoutMs: 5000,
  maxBytes: 10_000,
  ...overrides
});

const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
  Buffer.concat(await Array.fromAsync(stream));

describe('hostDownload', () => {
  it('streams the file', async () => {
    const body = await hostDownload({ url: `${origin}/file` }, policy());
    expect((await bytesOf(body)).length).toBe(1000);
  });

  it('sends the credential of the installation, and not one of the guest', async () => {
    const body = await hostDownload(
      { url: `${origin}/file`, headers: { authorization: 'Bearer guest', 'x-extra': '1' } },
      policy({ credential: 'secret' })
    );
    await bytesOf(body);
    expect(seen.authorization).toBe('Bearer secret');
    expect(seen['x-extra']).toBe('1');
  });

  it('refuses a host that is not approved', async () => {
    await expect(
      hostDownload({ url: `${origin}/file` }, policy({ approvedHosts: ['other.example.com'] }))
    ).rejects.toBeInstanceOf(HostFetchRefused);
  });

  it('refuses private networks unless allowed', async () => {
    await expect(
      hostDownload({ url: `${origin}/file` }, policy({ allowPrivateNetworks: false }))
    ).rejects.toBeInstanceOf(HostFetchRefused);
  });

  it('refuses an address with credentials in it', async () => {
    await expect(
      hostDownload({ url: `http://user:pw@127.0.0.1:1/file` }, policy())
    ).rejects.toBeInstanceOf(HostFetchRefused);
  });

  it('does not follow redirects', async () => {
    await expect(hostDownload({ url: `${origin}/redirect` }, policy())).rejects.toMatchObject({
      status: 302
    });
  });

  it('reports the status of a failed download', async () => {
    const error = await hostDownload({ url: `${origin}/missing` }, policy()).catch(e => e);
    expect(error).toBeInstanceOf(DownloadFailed);
    expect(error.status).toBe(404);
  });

  it('fails the stream when the file is larger than allowed', async () => {
    const body = await hostDownload({ url: `${origin}/file` }, policy({ maxBytes: 500 }));
    await expect(bytesOf(body)).rejects.toBeInstanceOf(HostFetchRefused);
  });

  it('fails the stream when it takes too long', async () => {
    const body = await hostDownload({ url: `${origin}/slow` }, policy({ timeoutMs: 200 }));
    await expect(bytesOf(body)).rejects.toThrow();
  });
});
