import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { DeliveryTargetDb } from '../db/deliveriesDatabase';
import { DeliveryError } from '../deliveryErrors';
import { FileRefusedError, type PutFile, type UploadRequest } from './assetUploader';
import { uploadToS3 } from './s3Uploader';
import { createSftpUploader, type SftpFiles } from './sftpUploader';
import { fingerprintOf } from './sftpSender';

const requestTo = (config: DeliveryTargetDb['config']): UploadRequest => ({
  target: { config, assets_folder: 'assets' } as DeliveryTargetDb,
  secret: 'hemlig',
  localRoot: undefined,
  runId: 'run',
  network: { allowPrivateNetworks: true, requireHttps: false, timeoutMs: 1000 },
  signal: new AbortController().signal
});
const file = (name: string) => ({ path: `assets/${name}`, content_type: 'image/jpeg' });
const failing = () =>
  Readable.from(
    (async function* () {
      yield Buffer.from('half');
      throw new Error('The source broke');
    })(),
    { objectMode: false }
  );
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => error
  );

describe('sftp', () => {
  const key = Buffer.from('host key');
  /** A server that keeps files in memory and, as most do, renames over none that exists. */
  const connect = ({ posix = true, refuses = '' } = {}) => {
    const files = new Map<string, string>();
    const calls: string[] = [];
    let isOpen = false;
    const move = (from: string, to: string) => {
      files.set(to, files.get(from)!);
      files.delete(from);
    };
    const client = {
      connect: async ({ hostVerifier }: { hostVerifier: (key: Buffer) => boolean }) => {
        calls.push('connect');
        if (!hostVerifier(key)) throw new Error('Host denied');
        isOpen = true;
      },
      put: async (content: Readable, path: string) => {
        if (!isOpen) throw new Error('Not connected');
        if (refuses !== '' && path.includes(refuses)) throw new Error('Failure hemlig');
        files.set(path, '');
        for await (const chunk of content) files.set(path, files.get(path)! + String(chunk));
      },
      posixRename: async (from: string, to: string) => {
        if (!posix) throw new Error('Server does not support this extended request');
        move(from, to);
      },
      rename: async (from: string, to: string) => {
        if (files.has(to)) throw new Error('Failure');
        move(from, to);
      },
      exists: async (path: string) => (files.has(path) ? '-' : false),
      mkdir: async (path: string, recursive: boolean) => calls.push(`mkdir ${path} ${recursive}`),
      delete: async (path: string) => files.delete(path),
      cwd: async () => {
        if (!isOpen) throw new Error('Not connected');
        return '/';
      },
      end: async () => {
        calls.push('end');
        isOpen = false;
      }
    };
    return {
      files,
      calls,
      drop: () => {
        isOpen = false;
      },
      upload: createSftpUploader(() => client as unknown as SftpFiles)
    };
  };
  const request = requestTo({
    host: '127.0.0.1',
    username: 'shop',
    host_key_sha256: fingerprintOf(key),
    path: '/in/'
  });

  it.each([true, false])('uploads over one connection, replacing a file: %s', async posix => {
    const { upload, files, calls } = connect({ posix });
    files.set('/in/assets/a.jpg', 'old');
    await upload(request, async put => {
      await Promise.all(['a', 'b'].map(name => put(file(`${name}.jpg`), Readable.from([name]))));
    });
    expect([...files].sort()).toEqual([
      ['/in/assets/a.jpg', 'a'],
      ['/in/assets/b.jpg', 'b']
    ]);
    expect(calls).toEqual(['connect', 'mkdir /in/assets true', 'end']);
  });

  it('goes on after a file that is refused or breaks off, and leaves no half of it', async () => {
    const { upload, files } = connect({ refuses: 'bad' });
    await upload(request, async put => {
      const refused = await outcome(put(file('bad.jpg'), Readable.from(['x'])));
      expect(refused).toBeInstanceOf(FileRefusedError);
      expect((refused as Error).message).not.toContain('hemlig');
      expect(await outcome(put(file('cut.jpg'), failing()))).toBeInstanceOf(FileRefusedError);
      await put(file('good.jpg'), Readable.from(['x']));
    });
    expect([...files.keys()]).toEqual(['/in/assets/good.jpg']);
  });

  it('fails as a whole when the connection is gone', async () => {
    const { upload, drop } = connect();
    const error = await outcome(
      upload(request, async put => {
        drop();
        await put(file('a.jpg'), Readable.from(['x']));
      })
    );
    expect(error).toBeInstanceOf(DeliveryError);
  });
});

describe('s3', () => {
  let server: Server;
  afterEach(() => server.close());

  /** Enough of a bucket for the real client, with large files in parts. */
  const bucket = async (status: (key: string) => number = () => 200) => {
    const objects = new Map<string, { size: number; type?: string | undefined }>();
    const parts = new Map<string, number>();
    const calls: string[] = [];
    server = createServer(async (request, response) => {
      let size = 0;
      for await (const chunk of request) size += (chunk as Buffer).byteLength;
      const url = new URL(request.url!, 'http://x');
      const key = url.pathname;
      calls.push(`${request.method} ${[...url.searchParams.keys()].filter(k => k !== 'x-id')}`);
      const answer = (code: number, body = '') => {
        response.writeHead(code, { etag: '"tag"', 'content-type': 'application/xml' });
        response.end(body);
      };
      if (status(key) !== 200) return answer(status(key), '<Error><Code>No</Code></Error>');
      if (url.searchParams.has('uploads')) {
        return answer(
          200,
          '<InitiateMultipartUploadResult><UploadId>u</UploadId></InitiateMultipartUploadResult>'
        );
      }
      if (request.method === 'DELETE') return answer(204);
      if (url.searchParams.has('partNumber')) {
        parts.set(key, (parts.get(key) ?? 0) + size);
        return answer(200);
      }
      if (request.method === 'POST') {
        objects.set(key, { size: parts.get(key)! });
        return answer(
          200,
          '<CompleteMultipartUploadResult><ETag>t</ETag></CompleteMultipartUploadResult>'
        );
      }
      objects.set(key, { size, type: request.headers['content-type'] });
      answer(200);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const request = requestTo({
      bucket: 'shop',
      region: 'eu-north-1',
      access_key_id: 'key',
      prefix: 'in/',
      endpoint: `http://127.0.0.1:${port}`
    });
    const upload = (use: (put: PutFile) => Promise<void>) => uploadToS3(request, use);
    return { objects, calls, upload };
  };

  it('uploads files below the prefix, large ones in parts', async () => {
    const { objects, calls, upload } = await bucket();
    const large = Array.from({ length: 12 }, () => Buffer.alloc(1024 * 1024, 1));
    await upload(async put => {
      await put(file('a.jpg'), Readable.from(['small'], { objectMode: false }));
      await put(file('b.jpg'), Readable.from(large, { objectMode: false }));
    });
    expect(objects.get('/shop/in/assets/a.jpg')).toEqual({ size: 5, type: 'image/jpeg' });
    expect(objects.get('/shop/in/assets/b.jpg')!.size).toBe(12 * 1024 * 1024);
    expect(calls.filter(call => call.includes('partNumber'))).toHaveLength(3);
  });

  it('makes no object of a file that breaks off', async () => {
    const { objects, upload } = await bucket();
    await upload(async put => {
      expect(await outcome(put(file('a.jpg'), failing()))).toBeInstanceOf(Error);
    });
    expect(objects.size).toBe(0);
  });

  it('tells one object that is refused from a bucket that is', async () => {
    const { upload } = await bucket(key => (key.includes('odd') ? 400 : 403));
    await upload(async put => {
      const send = (name: string) => outcome(put(file(name), Readable.from(['x'])));
      expect(await send('odd.jpg')).toBeInstanceOf(FileRefusedError);
      expect(await send('a.jpg')).toMatchObject({ name: 'DeliveryError', permanent: true });
    });
  });
});
