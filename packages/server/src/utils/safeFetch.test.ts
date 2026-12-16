import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FetchError, fetchFile, isPrivateAddress, urlProblem } from './safeFetch';

let server: Server;
let origin: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/file') return response.end('content');
    if (request.url === '/moved') return response.writeHead(302, { location: '/file' }).end();
    if (request.url === '/loop') return response.writeHead(302, { location: '/loop' }).end();
    if (request.url === '/inward') {
      return response.writeHead(302, { location: 'file:///etc/passwd' }).end();
    }
    if (request.url === '/slow') return response.write('a');
    return response.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const open = { allowPrivateNetworks: true, timeoutMs: 2_000 };
const read = async (path: string) =>
  new Response((await fetchFile(`${origin}${path}`, open)).body).text();

describe('fetchFile', () => {
  it('follows redirects to the file', async () => {
    expect(await read('/moved')).toBe('content');
  });

  it('refuses what is no file', async () => {
    await expect(read('/missing')).rejects.toThrow('The server answered 404');
    await expect(read('/loop')).rejects.toThrow('Too many redirects');
    await expect(read('/inward')).rejects.toThrow(FetchError);
  });

  it('gives up on a body that does not arrive', async () => {
    const { body } = await fetchFile(`${origin}/slow`, { ...open, timeoutMs: 100 });
    await expect(new Response(body).text()).rejects.toThrow('not received within 100 ms');
  });

  it('connects to no private network', async () => {
    const guarded = { allowPrivateNetworks: false, timeoutMs: 2_000 };
    const port = new URL(origin).port;
    for (const url of [
      `${origin}/file`,
      `http://localhost:${port}/file`,
      `http://[::1]:${port}/file`,
      `http://[::ffff:127.0.0.1]:${port}/file`,
      'http://2130706433/',
      'http://169.254.169.254/latest/meta-data'
    ]) {
      await expect(fetchFile(url, guarded), url).rejects.toThrow('private network');
    }
  });
});

describe('urlProblem', () => {
  it('takes only http and https without credentials', () => {
    const options = { allowPrivateNetworks: false };
    expect(urlProblem('ftp://example.com/a.jpg', options)).not.toBeNull();
    expect(urlProblem('http://user:secret@example.com/a.jpg', options)).not.toBeNull();
    expect(urlProblem('not a url', options)).not.toBeNull();
    expect(urlProblem('https://example.com/a.jpg', options)).toBeNull();
  });
});

describe('isPrivateAddress', () => {
  it('sees through forms that wrap an IPv4 address', () => {
    expect(isPrivateAddress('::ffff:7f00:1')).toBe(true);
    expect(isPrivateAddress('64:ff9b::a00:1')).toBe(true);
    expect(isPrivateAddress('64:ff9b::5db8:d822')).toBe(false);
  });
});
