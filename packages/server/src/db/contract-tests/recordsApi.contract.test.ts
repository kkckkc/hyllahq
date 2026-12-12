import { describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { createAuthProvider } from '../../auth/authProviderRegistry';
import { createJwtTokenService } from '../../auth/jwtTokenService';
import { loadServerConfig } from '../../config';
import { createAdminUser } from '../../domain/auth/createAdminUser';
import { databases } from './databases';

const config = loadServerConfig({ JWT_SECRET: 'x'.repeat(32) });
const workspace = 'default';
const now = new Date('2026-01-01T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`records API (${driver})`, () => {
    it('pages through a catalog’s roots and all their variants', async () => {
      const { db, dispose } = await create();
      try {
        const passwordHasher = argon2PasswordHasher;
        const credentials = { username: 'admin', password: 'correct horse' };
        await createAdminUser(db, passwordHasher, credentials);
        const app = createApp({
          db,
          config,
          passwordHasher,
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

        await db.entities.createEntityType({
          id: 'product',
          workspace_id: workspace,
          code: 'product',
          label: 'Product',
          plugin: null,
          sort_order: 0,
          created_at: now,
          updated_at: now
        });
        await db.entities.createFamily({
          id: 'default-family',
          workspace_id: workspace,
          entity_type_id: 'product',
          code: 'default',
          label: 'Default',
          is_default: true,
          sort_order: 0,
          created_at: now,
          updated_at: now
        });

        for (const [id, parentId] of [
          ['record-1', null],
          ['record-2', null],
          ['record-3', 'record-1'],
          ['record-4', 'record-2'],
          ['record-5', 'record-3']
        ] as const) {
          await db.entities.createEntity({
            id,
            workspace_id: workspace,
            entity_type_id: 'product',
            family_id: 'default-family',
            parent_id: parentId,
            variant_definition_id: null,
            axis_key: null,
            status: 'draft',
            created_at: now,
            updated_at: now
          });
        }
        for (const [code, rootId] of [
          ['se', 'record-1'],
          ['no', 'record-2']
        ] as const) {
          await db.catalogs.createCatalog({
            workspace_id: workspace,
            code,
            label: code,
            created_at: now
          });
          await db.catalogs.addToCatalog(workspace, rootId, code, now);
        }

        const list = async (catalog: string, after?: string) => {
          const query = new URLSearchParams({ catalog, limit: '2' });
          if (after !== undefined) query.set('after', after);
          const response = await app.request(`/api/workspaces/${workspace}/records?${query}`, {
            headers: { cookie }
          });
          expect(response.status).toBe(200);
          const { items, next } = (await response.json()) as {
            items: { id: string }[];
            next: string | null;
          };
          return { ids: items.map(item => item.id), next };
        };

        const first = await list('se');
        expect(first).toEqual({ ids: ['record-1', 'record-3'], next: 'record-3' });
        expect(await list('se', first.next!)).toEqual({ ids: ['record-5'], next: null });
        expect(await list('no')).toEqual({ ids: ['record-2', 'record-4'], next: null });
      } finally {
        await dispose();
      }
    });
  });
}
