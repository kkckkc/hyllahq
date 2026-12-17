import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiTokenDb } from '../../domain/apiTokens/db/apiTokensDatabase';
import { issueApiToken } from '../../domain/apiTokens/issueApiToken';
import * as securityEvents from '../../domain/auth/securityEvents';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const token = (userId: string, overrides: Partial<ApiTokenDb> = {}): ApiTokenDb => ({
  id: randomUUID(),
  user_id: userId,
  workspace_id: 'default',
  name: 'Importer',
  token_hash: randomUUID(),
  prefix: 'hqt_abc123',
  capabilities: ['workspace.view', 'data.view'],
  catalogs: [],
  locales: [],
  attribute_groups: [],
  created_at: now,
  expires_at: null,
  last_used_at: null,
  last_used_ip: null,
  revoked_at: null,
  created_by: userId,
  propose_only: false,
  ...overrides
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`api token repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let userId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      const user = await db.auth.createUser({
        id: randomUUID(),
        username: 'jane',
        email: null,
        display_name: 'Jane',
        auth_provider: 'local',
        password_hash: 'hash',
        is_active: true,
        is_admin: false,
        created_at: now,
        updated_at: now
      });
      userId = user.id;
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await dispose();
    });

    it('stores a token and finds it by its hash', async () => {
      const input = token(userId, {
        catalogs: ['web'],
        locales: ['sv-SE'],
        expires_at: new Date('2026-06-01T00:00:00.000Z')
      });
      await db.apiTokens.createToken(input);

      expect(await db.apiTokens.getTokenByHash(input.token_hash)).toEqual(input);
      expect(await db.apiTokens.getToken(input.id)).toEqual(input);
      expect(await db.apiTokens.getTokenByHash('unknown')).toBeNull();
    });

    it('rolls back both issuance writes when recording the event throws', async () => {
      const owner = (await db.auth.getUser(userId))!;
      await db.workspaces.setMemberRoles('default', userId, ['viewer'], now);
      const record = securityEvents.recordSecurityEvent;
      vi.spyOn(securityEvents, 'recordSecurityEvent').mockImplementationOnce(
        async (adapter, event) => {
          await record(adapter, event);
          throw new Error('Abort after event insert');
        }
      );

      await expect(
        issueApiToken(db, {
          owner,
          workspace: 'default',
          request: {
            name: 'Importer',
            capabilities: ['workspace.view'],
            catalogs: [],
            locales: [],
            attribute_groups: [],
            expires_at: null,
            propose_only: false
          },
          createdBy: userId,
          clientIp: null
        })
      ).rejects.toThrow('Abort after event insert');

      expect(await db.apiTokens.listUserTokens(userId)).toEqual([]);
      expect(await db.auth.listSecurityEvents()).toEqual([]);
    });

    it('rejects a hash in use and an unknown user', async () => {
      const input = token(userId);
      await db.apiTokens.createToken(input);

      await expect(
        db.apiTokens.createToken(token(userId, { token_hash: input.token_hash }))
      ).rejects.toMatchObject({ code: 'unique' });
      await expect(db.apiTokens.createToken(token(randomUUID()))).rejects.toMatchObject({
        code: 'foreign'
      });
    });

    it('lists the tokens of a user, newest first', async () => {
      const older = token(userId, { created_at: now });
      const newer = token(userId, {
        created_at: new Date(now.getTime() + 1000)
      });
      await db.apiTokens.createToken(older);
      await db.apiTokens.createToken(newer);

      expect((await db.apiTokens.listUserTokens(userId)).map(t => t.id)).toEqual([
        newer.id,
        older.id
      ]);
      expect(await db.apiTokens.listUserTokens(randomUUID())).toEqual([]);
    });

    it('revokes a token once', async () => {
      const input = token(userId);
      await db.apiTokens.createToken(input);
      const at = new Date(now.getTime() + 1000);

      expect(await db.apiTokens.revokeToken(input.id, at)).toBe(true);
      expect(await db.apiTokens.revokeToken(input.id, new Date())).toBe(false);
      expect((await db.apiTokens.getToken(input.id))?.revoked_at).toEqual(at);
    });

    it('records when and from where a token was used', async () => {
      const input = token(userId);
      await db.apiTokens.createToken(input);
      const at = new Date(now.getTime() + 5000);

      await db.apiTokens.recordUse(input.id, at, '203.0.113.7');

      expect(await db.apiTokens.getToken(input.id)).toMatchObject({
        last_used_at: at,
        last_used_ip: '203.0.113.7'
      });
    });

    it('records another use only once a minute has elapsed', async () => {
      const input = token(userId, { last_used_at: now, last_used_ip: '203.0.113.7' });
      await db.apiTokens.createToken(input);
      const tooSoon = new Date(now.getTime() + 59_999);
      const next = new Date(now.getTime() + 60_000);

      await db.apiTokens.recordUse(input.id, tooSoon, '203.0.113.8');
      expect(await db.apiTokens.getToken(input.id)).toMatchObject({
        last_used_at: now,
        last_used_ip: '203.0.113.7'
      });

      await db.apiTokens.recordUse(input.id, next, null);
      expect(await db.apiTokens.getToken(input.id)).toMatchObject({
        last_used_at: next,
        last_used_ip: null
      });
    });

    it('preserves the recorded use when an equal or older use arrives later', async () => {
      const input = token(userId);
      await db.apiTokens.createToken(input);
      const newer = new Date(now.getTime() + 120_000);
      await db.apiTokens.recordUse(input.id, newer, '203.0.113.7');

      await db.apiTokens.recordUse(input.id, newer, '203.0.113.8');
      await db.apiTokens.recordUse(input.id, now, '203.0.113.9');
      expect(await db.apiTokens.getToken(input.id)).toMatchObject({
        last_used_at: newer,
        last_used_ip: '203.0.113.7'
      });
    });

    it('records only one of two competing uses within the interval', async () => {
      const input = token(userId, { last_used_at: now });
      await db.apiTokens.createToken(input);
      const first = { last_used_at: new Date(now.getTime() + 60_000), last_used_ip: '203.0.113.7' };
      const second = {
        last_used_at: new Date(now.getTime() + 60_001),
        last_used_ip: '203.0.113.8'
      };

      const [firstRecorded, secondRecorded] = await Promise.all([
        db.apiTokens.recordUse(input.id, first.last_used_at, first.last_used_ip),
        db.apiTokens.recordUse(input.id, second.last_used_at, second.last_used_ip)
      ]);

      expect([firstRecorded, secondRecorded]).toContain(true);
      expect([firstRecorded, secondRecorded]).toContain(false);
      expect(await db.apiTokens.getToken(input.id)).toMatchObject(firstRecorded ? first : second);
    });
  });
}
