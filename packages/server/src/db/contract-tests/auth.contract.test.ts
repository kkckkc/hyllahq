import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RefreshSessionDb, UserDbCreate } from '../../domain/auth/db/authDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const user = (overrides: Partial<UserDbCreate> = {}): UserDbCreate => ({
  id: randomUUID(),
  username: 'Jane',
  email: 'Jane@example.com',
  display_name: 'Jane',
  auth_provider: 'local',
  password_hash: 'hash',
  is_active: true,
  is_admin: false,
  created_at: now,
  updated_at: now,
  ...overrides
});

const session = (userId: string, overrides: Partial<RefreshSessionDb> = {}): RefreshSessionDb => ({
  id: randomUUID(),
  family_id: 'family',
  user_id: userId,
  token_hash: randomUUID(),
  issued_at: now,
  expires_at: new Date(now.getTime() + 60_000),
  consumed_at: null,
  replaced_by: null,
  revoked_at: null,
  ...overrides
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`auth repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });

    afterEach(() => dispose());

    it('creates and finds users, ignoring case', async () => {
      const input = user();
      const created = await db.auth.createUser(input);

      expect(created).toEqual({ ...input, last_login_at: null });
      expect(await db.auth.countUsers()).toBe(1);
      expect(await db.auth.getUser(input.id)).toEqual(created);
      expect(await db.auth.getUserByUsername('JANE')).toEqual(created);
      expect(await db.auth.getUserByEmail('jane@EXAMPLE.com')).toEqual(created);
      expect(await db.auth.getUserByUsername('john')).toBeNull();
    });

    it('rejects duplicate usernames', async () => {
      await db.auth.createUser(user());

      await expect(
        db.auth.createUser(user({ username: 'jane', email: null }))
      ).rejects.toMatchObject({ code: 'unique' });
    });

    it('allows several users without email', async () => {
      await db.auth.createUser(user({ username: 'a', email: null }));
      await db.auth.createUser(user({ username: 'b', email: null }));

      expect(await db.auth.countUsers()).toBe(2);
    });

    it('records the last login', async () => {
      const { id } = await db.auth.createUser(user());
      await db.auth.updateUserLastLogin(id, now);

      expect((await db.auth.getUser(id))?.last_login_at).toEqual(now);
    });

    it('consumes a refresh session only once', async () => {
      const { id } = await db.auth.createUser(user());
      const input = session(id);
      await db.auth.createRefreshSession(input);

      expect(await db.auth.getRefreshSessionByTokenHash(input.token_hash)).toEqual(input);
      expect(await db.auth.consumeRefreshSession(input.id, now, 'next')).toBe(true);
      expect(await db.auth.consumeRefreshSession(input.id, now, 'next')).toBe(false);
    });

    it('revokes every session in a family', async () => {
      const { id } = await db.auth.createUser(user());
      const input = session(id);
      await db.auth.createRefreshSession(input);
      await db.auth.revokeRefreshSessionFamily('family', now);

      expect(await db.auth.consumeRefreshSession(input.id, now, 'next')).toBe(false);
    });

    it('rolls back a failed transaction', async () => {
      await expect(
        db.core.transaction(async tx => {
          await tx.auth.createUser(user());
          throw new Error('abort');
        })
      ).rejects.toThrow('abort');

      expect(await db.auth.countUsers()).toBe(0);
    });

    it('rolls back a savepoint without losing the transaction', async () => {
      await db.core.transaction(async tx => {
        await tx.auth.createUser(user({ username: 'kept', email: null }));
        await tx.core
          .savepoint(async inner => {
            await inner.auth.createUser(user({ username: 'dropped', email: null }));
            throw new Error('abort');
          })
          .catch(() => {});
      });

      expect(await db.auth.countUsers()).toBe(1);
    });
  });
}
