import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { contract } from '@hyllahq/api-types/contract';
import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { JsonifiedClient } from '@orpc/openapi-client';
import { OpenAPILink } from '@orpc/openapi-client/fetch';
import { inject } from 'vitest';

export type Driver = 'sqlite' | 'postgres';
export type Api = JsonifiedClient<ContractRouterClient<typeof contract>>;

export const adminUsername = 'api-admin';
export const adminPassword = 'orange-kettle-42';

const serverDir = resolve(import.meta.dirname, '../../../server');
const postgresUrl = process.env['TEST_DATABASE_URL'];

// Never let CI pass without having covered PostgreSQL
if (process.env['CI'] && !postgresUrl) throw new Error('TEST_DATABASE_URL must be set in CI');

export const drivers: { driver: Driver; skip: boolean }[] = [
  { driver: 'sqlite', skip: false },
  { driver: 'postgres', skip: !postgresUrl }
];

const freePort = () =>
  new Promise<number>((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolvePort(port));
    });
  });

const run = (args: string[], env: Record<string, string>) =>
  new Promise<void>((resolveRun, reject) => {
    const child = spawn('pnpm', args, { cwd: serverDir, env: { ...process.env, ...env } });
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    child.on('exit', code =>
      code === 0 ? resolveRun() : reject(new Error(`pnpm ${args.join(' ')} failed:\n${output}`))
    );
  });

export type RunningServer = {
  url: string;
  /** A client signed in as the seeded admin. */
  api: Api;
  /** A client that is not signed in. */
  anonymous: Api;
  /** A client that signs in with this bearer token, such as an API token. */
  client: (token: string) => Api;
};

const createClient = (url: string, token?: string): Api =>
  createORPCClient(
    new OpenAPILink(contract, {
      url: `${url}/api`,
      fetch: request => {
        const headers = new Headers(request.headers);
        if (token) headers.set('authorization', `Bearer ${token}`);
        return fetch(new Request(request, { headers }));
      }
    })
  );

/**
 * Seeds a fresh database with the small test dataset and starts the real server against it. The global
 * setup does this once per driver, so that the test files share the cost of starting the server.
 */
export const startServer = async (
  driver: Driver
): Promise<{ url: string; stop: () => Promise<void> }> => {
  const port = await freePort();
  const directory = mkdtempSync(join(tmpdir(), 'hyllahq-e2e-'));
  const env: Record<string, string> = {
    NODE_ENV: 'development',
    DB_DRIVER: driver,
    STORAGE_DRIVER: 'fs',
    STORAGE_FS_PATH: join(directory, 'files'),
    JWT_SECRET: 'api-only-secret-that-is-at-least-32-characters',
    PORT: String(port),
    ADMIN_USERNAME: adminUsername,
    ADMIN_PASSWORD: adminPassword,
    ...(driver === 'postgres'
      ? { DATABASE_URL: postgresUrl! }
      : { SQLITE_PATH: join(directory, `${randomUUID()}.db`) })
  };

  await run(['bootstrap', '--no-setup-file', '--dataset', 'test'], env);

  const child: ChildProcess = spawn('pnpm', ['start'], {
    cwd: serverDir,
    env: { ...process.env, ...env }
  });
  let output = '';
  child.stdout?.on('data', chunk => (output += chunk));
  child.stderr?.on('data', chunk => (output += chunk));

  const url = `http://localhost:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) break;
    } catch {
      // Not listening yet
    }
    if (Date.now() > deadline || child.exitCode !== null) {
      child.kill();
      throw new Error(`The server did not start:\n${output}`);
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 250));
  }

  return {
    url,
    stop: () =>
      new Promise<void>(resolveStop => {
        child.once('exit', () => resolveStop());
        child.kill();
      })
  };
};

/** Connects to the server that the global setup started for the driver. */
export const connectServer = async (driver: Driver): Promise<RunningServer> => {
  const url = inject('serverUrls')[driver];
  if (!url) throw new Error(`No server is running for ${driver}`);
  const anonymous = createClient(url);
  const tokens = await anonymous.auth.login({ username: adminUsername, password: adminPassword });
  return {
    url,
    api: createClient(url, tokens.access_token),
    anonymous,
    client: token => createClient(url, token)
  };
};
