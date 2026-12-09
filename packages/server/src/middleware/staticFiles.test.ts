import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { H3 } from 'h3';
import { beforeAll, describe, expect, it } from 'vitest';
import { createStaticFilesMiddleware } from './staticFiles';

let app: H3;

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hyllahq-static-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<html>shell</html>');
  await writeFile(join(dir, 'assets', 'app.js'), 'console.log(1)');
  app = new H3();
  app.use(createStaticFilesMiddleware(dir));
  app.get('/api/ping', () => 'pong');
});

describe('createStaticFilesMiddleware', () => {
  it('serves files with their content type', async () => {
    const response = await app.request('/assets/app.js');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('javascript');
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(await response.text()).toBe('console.log(1)');
  });

  it('serves the app shell at the root and for client-side routes', async () => {
    for (const path of ['/', '/entities/123']) {
      const response = await app.request(path);

      expect(await response.text()).toBe('<html>shell</html>');
      expect(response.headers.get('cache-control')).toBe('no-cache');
    }
  });

  it('leaves API paths to the API handlers', async () => {
    expect(await (await app.request('/api/ping')).text()).toBe('pong');
    expect((await app.request('/api/missing')).status).toBe(404);
  });

  it('answers 404 for a missing asset', async () => {
    expect((await app.request('/assets/missing.js')).status).toBe(404);
  });

  it('does not serve files outside the directory', async () => {
    const response = await app.request('/..%2F..%2Fetc/passwd');

    expect(await response.text()).not.toContain('root:');
  });

  it('only handles GET and HEAD', async () => {
    expect((await app.request('/', { method: 'POST' })).status).toBe(404);
  });
});
