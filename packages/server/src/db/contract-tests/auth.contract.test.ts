import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InviteDb, RefreshSessionDb, UserDbCreate } from '../../domain/auth/db/authDatabase';
import { purgeExpiredLoginData, reserveAttempt } from '../../domain/auth/loginProtection';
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
  origin: 'login',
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

      expect(created).toEqual({
        ...input,
        ui_language: null,
        time_zone: null,
        format_locale: null,
        kind: 'person',
        service_workspace_id: null,
        last_login_at: null
      });
      expect(await db.auth.countUsers()).toBe(1);
      expect(await db.auth.getUser(input.id)).toEqual(created);
      expect(await db.auth.getUserByUsername('JANE')).toEqual(created);
      expect(await db.auth.getUserByEmail('jane@EXAMPLE.com')).toEqual(created);
      expect(await db.auth.getUserByUsername('john')).toBeNull();
    });

    it('keeps one identity per issuer and user', async () => {
      const { id } = await db.auth.createUser(user());
      const identity = {
        issuer: 'https://idp.example',
        subject: 's1',
        user_id: id,
        created_at: now
      };
      await db.auth.createIdentity(identity);

      expect(await db.auth.getIdentity(identity.issuer, 's1')).toEqual(identity);
      expect(await db.auth.getIdentity(identity.issuer, 'S1')).toBeNull();
      await db.auth.createIdentity({ ...identity, issuer: 'https://other.example' });
      expect(await db.auth.listUserIdentities(id)).toHaveLength(2);
      await expect(db.auth.createIdentity({ ...identity, subject: 's2' })).rejects.toMatchObject({
        code: 'unique'
      });
      const second = await db.auth.createUser(user({ username: 'john', email: null }));
      await expect(
        db.auth.createIdentity({ ...identity, user_id: second.id })
      ).rejects.toMatchObject({ code: 'unique' });
    });

    it('keeps service accounts per workspace', async () => {
      await db.workspaces.createWorkspace({
        id: 'hemma',
        name: 'Hemma',
        created_at: now
      });
      const service = (username: string, workspace: string, created_at = now) =>
        user({
          username,
          email: null,
          auth_provider: 'service',
          password_hash: null,
          kind: 'service',
          service_workspace_id: workspace,
          created_at
        });
      const later = new Date(now.getTime() + 1000);
      const second = await db.auth.createUser(service('svc-b', 'default', later));
      const first = await db.auth.createUser(service('svc-a', 'default'));
      await db.auth.createUser(service('svc-c', 'hemma'));
      await db.auth.createUser(user({ username: 'person', email: null }));

      expect(first).toMatchObject({
        kind: 'service',
        service_workspace_id: 'default'
      });
      expect((await db.auth.listServiceAccounts('default')).map(u => u.id)).toEqual([
        first.id,
        second.id
      ]);
      expect(await db.auth.listServiceAccounts('nowhere')).toEqual([]);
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

    it('lists and updates users', async () => {
      const first = await db.auth.createUser(user({ username: 'a', email: null }));
      await db.auth.createUser(user({ username: 'b', email: null }));
      const later = new Date(now.getTime() + 1000);

      const updated = await db.auth.updateUser(
        first.id,
        {
          display_name: 'Ay',
          is_admin: true,
          is_active: false,
          email: undefined
        },
        later
      );

      expect(updated).toMatchObject({
        display_name: 'Ay',
        is_admin: true,
        is_active: false
      });
      expect(updated?.updated_at).toEqual(later);
      expect((await db.auth.listUsers()).map(u => u.username).sort()).toEqual(['a', 'b']);
      expect(await db.auth.updateUser(randomUUID(), { is_admin: true }, later)).toBeNull();
    });

    it('keeps the language, time zone and format a user chose', async () => {
      const { id } = await db.auth.createUser(user({ username: 'a', email: null }));
      expect(await db.auth.getUser(id)).toMatchObject({
        ui_language: null,
        time_zone: null,
        format_locale: null
      });

      await db.auth.updateUser(id, { ui_language: 'sv', time_zone: 'Europe/Stockholm' }, now);
      await db.auth.updateUser(id, { format_locale: 'sv-SE' }, now);
      expect(await db.auth.getUser(id)).toMatchObject({
        ui_language: 'sv',
        time_zone: 'Europe/Stockholm',
        format_locale: 'sv-SE'
      });
    });

    it('revokes all sessions of a user, and only that user', async () => {
      const a = await db.auth.createUser(user({ username: 'a', email: null }));
      const b = await db.auth.createUser(user({ username: 'b', email: null }));
      const first = session(a.id, { family_id: 'one' });
      const second = session(a.id, { family_id: 'two' });
      const other = session(b.id, { family_id: 'three' });
      for (const s of [first, second, other]) await db.auth.createRefreshSession(s);

      await db.auth.revokeUserRefreshSessions(a.id, now);

      expect(await db.auth.consumeRefreshSession(first.id, now, 'n')).toBe(false);
      expect(await db.auth.consumeRefreshSession(second.id, now, 'n')).toBe(false);
      expect(await db.auth.consumeRefreshSession(other.id, now, 'n')).toBe(true);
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

    it('revokes switcher sessions without revoking regular sign-ins', async () => {
      const { id } = await db.auth.createUser(user());
      const regular = session(id, { family_id: 'login' });
      const first = session(id, { origin: 'dev-switcher' });
      const next = session(id, { origin: 'dev-switcher' });
      for (const input of [regular, first, next]) await db.auth.createRefreshSession(input);
      expect(await db.auth.consumeRefreshSession(first.id, now, next.id)).toBe(true);

      await db.auth.revokeDevSwitcherRefreshSessions(now);
      await db.auth.revokeDevSwitcherRefreshSessions(new Date(now.getTime() + 1000));

      expect(await db.auth.getRefreshSessionById(first.id)).toMatchObject({
        origin: 'dev-switcher',
        revoked_at: now
      });
      expect(await db.auth.getRefreshSessionById(next.id)).toMatchObject({ revoked_at: now });
      expect(await db.auth.getRefreshSessionById(regular.id)).toEqual(regular);
    });

    it('saves and deletes throttle counters', async () => {
      const empty = await db.auth.lockThrottle('key', now);
      expect(empty).toMatchObject({
        failures: 0,
        lockouts: 0,
        locked_until: null
      });

      const saved = {
        ...empty,
        failures: 2,
        last_attempt_at: now,
        locked_until: now
      };
      await db.auth.saveThrottle(saved);
      expect(await db.auth.lockThrottle('key', new Date())).toEqual(saved);

      await db.auth.deleteThrottle('key');
      expect((await db.auth.lockThrottle('key', now)).failures).toBe(0);
    });

    it('limits concurrent attempts', async () => {
      const results = await Promise.all(
        Array.from({ length: 12 }, () => reserveAttempt(db, 'account', 'ip', now))
      );

      expect(results.filter(result => result.status === 'reserved')).toHaveLength(5);
    });

    it('purges expired events and counters', async () => {
      const event = {
        type: 'login_failed' as const,
        username: 'jane',
        user_id: null,
        client_ip: null
      };
      const old = new Date(now.getTime() - 91 * 86_400_000);
      await db.auth.createSecurityEvent({
        ...event,
        id: 'old',
        occurred_at: old
      });
      await db.auth.createSecurityEvent({
        ...event,
        id: 'new',
        occurred_at: now
      });
      await db.auth.saveThrottle({
        ...(await db.auth.lockThrottle('stale', old)),
        failures: 3
      });

      await purgeExpiredLoginData(db, 90, now);

      expect(await db.auth.listSecurityEvents()).toEqual([
        { ...event, id: 'new', occurred_at: now, actor_user_id: null, target_token_id: null }
      ]);
      expect((await db.auth.lockThrottle('stale', now)).failures).toBe(0);
    });

    it('records the administrator and token on a service-account revocation event', async () => {
      const event = {
        id: randomUUID(),
        occurred_at: now,
        type: 'api_token_revoked',
        username: 'svc-erp',
        user_id: 'service-account',
        client_ip: null,
        actor_user_id: 'administrator',
        target_token_id: 'revoked-token'
      } as const;

      await db.auth.createSecurityEvent(event);

      expect(await db.auth.listSecurityEvents()).toEqual([event]);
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

    const invite = (invitedBy: string, overrides: Partial<InviteDb> = {}): InviteDb => ({
      id: randomUUID(),
      workspace_id: 'ws',
      email: 'new@example.com',
      roles: ['editor'],
      scoped_roles: [{ role: 'viewer', catalogs: ['a'], locales: [], attribute_groups: [] }],
      token_hash: null,
      status: 'pending',
      invited_by: invitedBy,
      created_at: now,
      expires_at: new Date(now.getTime() + 60_000),
      sent_at: null,
      send_failed: false,
      supplier_id: null,
      ...overrides
    });

    it('keeps one pending invite per address, and closes each only once', async () => {
      const inviter = await db.auth.createUser(user());
      await db.workspaces.createWorkspace({
        id: 'ws',
        name: 'Workspace',
        created_at: now
      });
      const first = invite(inviter.id);
      await db.auth.createInvite(first);

      await expect(db.auth.createInvite(invite(inviter.id))).rejects.toMatchObject({
        code: 'unique'
      });
      expect(await db.auth.getPendingInvite('ws', 'new@example.com')).toEqual(first);

      await db.auth.updateInvite(first.id, { token_hash: 'hash', sent_at: now, send_failed: true });
      expect(await db.auth.getInviteByTokenHash('hash')).toMatchObject({
        sent_at: now,
        send_failed: true
      });

      expect(await db.auth.closeInvite(first.id, 'declined')).toBe(true);
      expect(await db.auth.closeInvite(first.id, 'accepted')).toBe(false);
      expect((await db.auth.listOpenInvites('ws')).map(row => row.status)).toEqual(['declined']);
      expect(await db.auth.closeInvite(first.id, 'revoked', ['pending', 'declined'])).toBe(true);
      expect(await db.auth.listOpenInvites('ws')).toEqual([]);

      await db.auth.deleteInvitesExpiredBefore(new Date(now.getTime() + 120_000));
      expect(await db.auth.getInvite(first.id)).toBeNull();
    });

    it('lets a password reset be used once', async () => {
      const owner = await db.auth.createUser(user());
      const reset = {
        id: randomUUID(),
        user_id: owner.id,
        token_hash: 'hash',
        created_at: now,
        expires_at: new Date(now.getTime() + 60_000),
        consumed_at: null
      };
      await db.auth.createPasswordReset(reset);
      await db.auth.createPasswordReset({ ...reset, id: randomUUID(), token_hash: 'other' });

      expect(await db.auth.getPasswordResetByTokenHash('hash')).toEqual(reset);
      expect(await db.auth.consumePasswordReset(reset.id, now)).toBe(true);
      expect(await db.auth.consumePasswordReset(reset.id, now)).toBe(false);
      await db.auth.consumeUserPasswordResets(owner.id, now);
      expect((await db.auth.getPasswordResetByTokenHash('other'))?.consumed_at).toEqual(now);

      await db.auth.deletePasswordResetsExpiredBefore(new Date(now.getTime() + 120_000));
      expect(await db.auth.getPasswordResetByTokenHash('hash')).toBeNull();
    });
  });
}
