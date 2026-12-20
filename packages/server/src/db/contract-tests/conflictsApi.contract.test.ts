import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { conflictRevision } from '../../domain/conflicts/conflictRevision';
import { createAdminUser } from '../../domain/auth/createAdminUser';
import { setValue } from '../../domain/values/valueService';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const credentials = { username: 'admin', password: 'correct horse' };
const base = '/api/workspaces/default';
const now = new Date();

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

/** An entity with a value set by hand that an import disagrees with, leaving an open conflict. */
const raiseConflict = async (db: DatabaseAdapter, call: Awaited<ReturnType<typeof signIn>>) => {
  const typeId = randomUUID();
  const familyId = randomUUID();
  const groupId = randomUUID();
  const entityId = randomUUID();
  await db.entities.createEntityType({
    id: typeId,
    workspace_id: 'default',
    code: 'product',
    label: 'Product',
    plugin: null,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.entities.createFamily({
    id: familyId,
    workspace_id: 'default',
    entity_type_id: typeId,
    code: 'default',
    label: 'Default',
    is_default: true,
    sort_order: 0,
    created_at: now,
    updated_at: now
  });
  await db.attributes.createGroup({
    id: groupId,
    workspace_id: 'default',
    code: 'all',
    label: 'All',
    scope_kind: 'global',
    scope_id: null,
    sort_order: 0,
    sources: null,
    created_at: now,
    updated_at: now
  });
  await db.entities.setEntityTypeGroups('default', typeId, [groupId]);
  await db.entities.createEntity({
    id: entityId,
    workspace_id: 'default',
    entity_type_id: typeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: null,
    axis_key: null,
    status: 'draft',
    created_at: now,
    updated_at: now
  });
  const attribute = await call('POST', `${base}/attributes`, {
    code: 'sku',
    label: 'SKU',
    type: 'text',
    config: {},
    group_ids: [groupId]
  });
  expect(attribute.status).toBe(201);
  const { id: attributeId } = await attribute.json();
  const byHand = await call('PUT', `${base}/entities/${entityId}/values/${attributeId}/*/*/*`, {
    value: 'by hand'
  });
  expect(byHand.status).toBe(200);
  await setValue(
    db,
    { workspaceId: 'default', job: 'run-1' },
    { entityId, attributeId, source: 'import:erp' },
    'from ERP'
  );
  const [conflict] = await db.conflicts.listConflicts('default', { status: 'open' });
  return conflict!;
};

const reachCheckpoint = (checkpoint: Promise<void>, request: Promise<Response>) =>
  Promise.race([
    checkpoint,
    request.then(response => {
      throw new Error(
        `Resolve returned ${response.status} before reaching its transaction checkpoint`
      );
    })
  ]);

for (const { driver, create, skip } of databases) {
  // SQLite runs one transaction at a time, so two resolutions cannot overlap there
  describe.skipIf(skip || driver === 'sqlite')(
    `concurrent conflict resolutions (${driver})`,
    () => {
      let fixture: Awaited<ReturnType<typeof create>>;

      beforeEach(async () => {
        fixture = await create();
      });

      afterEach(() => fixture?.dispose());

      it.each(['accept', 'reject'])(
        'changes no value when %s loses to another resolution',
        async resolution => {
          const { db } = fixture;
          const call = await signIn(db);
          const conflict = await raiseConflict(db, call);
          const path = `${base}/conflicts/${conflict.id}/resolve`;
          const revision = conflictRevision(conflict.manual_value, conflict.upstream_value);
          const candidates = () => db.values.listCandidates('default', [conflict.entity_id]);
          const before = await candidates();

          const firstPaused = Promise.withResolvers<void>();
          const resumeFirst = Promise.withResolvers<void>();
          const transaction = db.core.transaction;
          let transactionsStarted = 0;
          db.core.transaction = callback => {
            transactionsStarted += 1;
            if (transactionsStarted !== 1) return transaction(callback);

            // Pauses after the conflict and both candidates are read, before the conflict is closed
            return transaction(async tx => {
              const close = tx.conflicts.closeConflict;
              tx.conflicts.closeConflict = async (...args) => {
                firstPaused.resolve();
                await resumeFirst.promise;
                return close.apply(tx.conflicts, args);
              };
              try {
                return await callback(tx);
              } finally {
                tx.conflicts.closeConflict = close;
              }
            });
          };

          const first = call('POST', path, { resolution, revision });
          try {
            await reachCheckpoint(firstPaused.promise, first);
            const second = await call('POST', path, { resolution: 'dismiss', revision });
            expect(second.status).toBe(200);
          } finally {
            resumeFirst.resolve();
            await Promise.allSettled([first]);
            db.core.transaction = transaction;
          }

          expect((await first).status).toBe(409);
          expect(await db.conflicts.getConflict('default', conflict.id)).toMatchObject({
            status: 'dismissed'
          });
          expect(await candidates()).toEqual(before);
        }
      );
    }
  );
}
