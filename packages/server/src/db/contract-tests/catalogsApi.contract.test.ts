import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createAdminUser } from '../../domain/auth/createAdminUser';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const credentials = { username: 'admin', password: 'correct horse' };
const catalogs = '/api/workspaces/default/catalogs';
const channels = '/api/workspaces/default/channels';

const signIn = async (db: DatabaseAdapter) => {
  const passwordHasher = argon2PasswordHasher;
  await createAdminUser(db, passwordHasher, credentials);
  const app = createApp({
    db,
    passwordHasher,
    config,
    authProvider: createAuthProvider('local', { db, passwordHasher }),
    tokenService: createJwtTokenService(config.jwt)
  });
  const login = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials)
  });
  expect(login.status).toBe(200);
  const cookie = login.headers
    .getSetCookie()
    .map(value => value.split(';')[0])
    .join('; ');
  return async (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
};

const raceAtTransaction = async (
  db: DatabaseAdapter,
  startFirst: () => Promise<Response>,
  startSecond: () => Promise<Response>
) => {
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const transaction = db.core.transaction;
  db.core.transaction = async callback => {
    db.core.transaction = transaction;
    paused.resolve();
    await resume.promise;
    return transaction(callback);
  };

  const first = startFirst();
  let second: Response;
  try {
    await Promise.race([
      paused.promise,
      first.then(response => {
        throw new Error(`Request returned ${response.status} before entering its transaction`);
      })
    ]);
    second = await startSecond();
  } finally {
    db.core.transaction = transaction;
    resume.resolve();
    await Promise.allSettled([first]);
  }
  return { first: await first, second };
};

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`catalog deletion and channel assignment (${driver})`, () => {
    let fixture: Awaited<ReturnType<typeof create>>;
    let call: Awaited<ReturnType<typeof signIn>>;

    beforeEach(async () => {
      fixture = await create();
      call = await signIn(fixture.db);
      expect((await call('POST', catalogs, { code: 'shop', label: 'Shop' })).status).toBe(201);
    });

    afterEach(() => fixture?.dispose());

    const auditActions = async () => {
      const { items } = await fixture.db.audit.listEntries({
        workspaceId: 'default',
        limit: 20,
        offset: 0
      });
      return items.map(({ target_kind, target_id, action }) => [target_kind, target_id, action]);
    };

    describe.each(['create', 'reassign'] as const)('channel %s', operation => {
      const reassign = operation === 'reassign';
      const createChannel = (catalog_code: string) =>
        call('POST', channels, { code: 'web', label: 'Web', catalog_code });
      const assign = () =>
        reassign
          ? call('PATCH', `${channels}/web`, { catalog_code: 'shop', label: 'Updated web' })
          : createChannel('shop');
      const deleteCatalog = () => call('DELETE', `${catalogs}/shop`);

      beforeEach(async () => {
        if (reassign) {
          expect((await call('POST', catalogs, { code: 'old', label: 'Old' })).status).toBe(201);
          expect((await createChannel('old')).status).toBe(201);
        }
      });

      it('returns a conflict if assignment commits after the delete checked for references', async () => {
        const { db } = fixture;
        const before = await auditActions();
        const { first: deletion, second: assignment } = await raceAtTransaction(
          db,
          deleteCatalog,
          assign
        );

        expect(assignment.status).toBe(reassign ? 200 : 201);
        expect(deletion.status).toBe(409);
        expect(await deletion.json()).toMatchObject({
          message:
            'A channel, category tree, record, value or member still belongs to the catalog, or a rule sets defaults for it'
        });
        expect(await db.catalogs.getCatalog('default', 'shop')).toMatchObject({ code: 'shop' });
        expect(await db.locales.getChannel('default', 'web')).toMatchObject({
          catalog_code: 'shop'
        });
        expect(await auditActions()).toEqual([
          ['channel', 'web', reassign ? 'update' : 'create'],
          ...before
        ]);
      });

      it('rejects the assignment if deletion commits first', async () => {
        const { db } = fixture;
        const before = await auditActions();
        const { first: assignment, second: deletion } = await raceAtTransaction(
          db,
          assign,
          deleteCatalog
        );

        expect(deletion.status).toBe(200);
        expect(assignment.status).toBe(400);
        expect(await assignment.json()).toMatchObject({
          message: 'The catalog of the channel was not found'
        });
        expect(await db.catalogs.getCatalog('default', 'shop')).toBeNull();
        const saved = await db.locales.getChannel('default', 'web');
        if (reassign) {
          expect(saved).toMatchObject({ catalog_code: 'old', label: 'Web' });
        } else {
          expect(saved).toBeNull();
        }
        expect(await auditActions()).toEqual([['catalog', 'shop', 'delete'], ...before]);
      });
    });
  });
}
