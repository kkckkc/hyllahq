import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AuthDatabase,
  IdentityDb,
  InviteDb,
  InviteDbUpdate,
  InviteStatus,
  PasswordResetDb,
  RefreshSessionDb,
  SecurityEventCreateDb,
  SecurityEventDb,
  ThrottleDb,
  UserDbCreate,
  UserDbResult,
  UserDbUpdate
} from './authDatabase';

type InviteRow = Omit<InviteDb, 'roles' | 'scoped_roles'> & {
  roles: string;
  scoped_roles: string;
};

const mapInvite = (row: InviteRow): InviteDb => ({
  ...row,
  roles: JSON.parse(row.roles),
  scoped_roles: JSON.parse(row.scoped_roles)
});

export class PostgresAuthDatabase extends PostgresDatabaseBase implements AuthDatabase {
  async countUsers() {
    const rows = await this.sql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM app_user
    `.catch(normalizePostgresError);
    return rows[0]!.count;
  }

  async createUser(user: UserDbCreate) {
    const rows = await this.sql<UserDbResult[]>`
      INSERT INTO app_user ${this.sql({ kind: 'person', service_workspace_id: null, ...user })}
      RETURNING *
    `.catch(normalizePostgresError);
    return rows[0]!;
  }

  async getUser(id: string) {
    const rows = await this.sql<UserDbResult[]>`
      SELECT * FROM app_user WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getUserByUsername(username: string) {
    const rows = await this.sql<UserDbResult[]>`
      SELECT * FROM app_user WHERE lower(username) = lower(${username})
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getUserByEmail(email: string) {
    const rows = await this.sql<UserDbResult[]>`
      SELECT * FROM app_user WHERE lower(email) = lower(${email})
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async updateUserLastLogin(id: string, at: Date) {
    await this.sql`
      UPDATE app_user SET last_login_at = ${at} WHERE id = ${id}
    `.catch(normalizePostgresError);
  }

  async listUsers() {
    const rows = await this.sql<UserDbResult[]>`
      SELECT * FROM app_user ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listServiceAccounts(workspaceId: string) {
    const rows = await this.sql<UserDbResult[]>`
      SELECT * FROM app_user WHERE kind = 'service' AND service_workspace_id = ${workspaceId}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async updateUser(id: string, changes: UserDbUpdate, at: Date) {
    const defined = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined)
    );
    const rows = await this.sql<UserDbResult[]>`
      UPDATE app_user SET ${this.sql({ ...defined, updated_at: at })}
      WHERE id = ${id} RETURNING *
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getIdentity(issuer: string, subject: string) {
    const rows = await this.sql<IdentityDb[]>`
      SELECT * FROM auth_identity WHERE issuer = ${issuer} AND subject = ${subject}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createIdentity(identity: IdentityDb) {
    await this.sql`
      INSERT INTO auth_identity ${this.sql(identity)}
    `.catch(normalizePostgresError);
  }

  async listUserIdentities(userId: string) {
    const rows = await this.sql<IdentityDb[]>`
      SELECT * FROM auth_identity WHERE user_id = ${userId} ORDER BY issuer
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async createRefreshSession(session: RefreshSessionDb) {
    await this.sql`
      INSERT INTO auth_refresh_session ${this.sql(session)}
    `.catch(normalizePostgresError);
  }

  async getRefreshSessionById(id: string) {
    const rows = await this.sql<RefreshSessionDb[]>`
      SELECT * FROM auth_refresh_session WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getRefreshSessionByTokenHash(tokenHash: string) {
    const rows = await this.sql<RefreshSessionDb[]>`
      SELECT * FROM auth_refresh_session WHERE token_hash = ${tokenHash}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async consumeRefreshSession(id: string, at: Date, replacedBy: string) {
    const result = await this.sql`
      UPDATE auth_refresh_session SET consumed_at = ${at}, replaced_by = ${replacedBy}
      WHERE id = ${id} AND consumed_at IS NULL AND revoked_at IS NULL
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async revokeRefreshSessionFamily(familyId: string, at: Date) {
    await this.sql`
      UPDATE auth_refresh_session SET revoked_at = ${at}
      WHERE family_id = ${familyId} AND revoked_at IS NULL
    `.catch(normalizePostgresError);
  }

  async revokeDevSwitcherRefreshSessions(at: Date) {
    await this.sql`
      UPDATE auth_refresh_session SET revoked_at = ${at}
      WHERE origin = 'dev-switcher' AND revoked_at IS NULL
    `.catch(normalizePostgresError);
  }

  async revokeUserRefreshSessions(userId: string, at: Date) {
    await this.sql`
      UPDATE auth_refresh_session SET revoked_at = ${at}
      WHERE user_id = ${userId} AND revoked_at IS NULL
    `.catch(normalizePostgresError);
  }

  async lockThrottle(key: string, now: Date) {
    // The no-op update locks an existing row and returns it, in one statement
    const rows = await this.sql<ThrottleDb[]>`
      INSERT INTO auth_throttle (key, failures, lockouts, window_started_at)
      VALUES (${key}, 0, 0, ${now})
      ON CONFLICT (key) DO UPDATE SET key = excluded.key
      RETURNING *
    `.catch(normalizePostgresError);
    return rows[0]!;
  }

  async saveThrottle(throttle: ThrottleDb) {
    await this.sql`
      UPDATE auth_throttle SET
        failures = ${throttle.failures},
        lockouts = ${throttle.lockouts},
        window_started_at = ${throttle.window_started_at},
        last_attempt_at = ${throttle.last_attempt_at},
        locked_until = ${throttle.locked_until}
      WHERE key = ${throttle.key}
    `.catch(normalizePostgresError);
  }

  async deleteThrottle(key: string) {
    await this.sql`DELETE FROM auth_throttle WHERE key = ${key}`.catch(normalizePostgresError);
  }

  async deleteStaleThrottles(before: Date) {
    await this.sql`
      DELETE FROM auth_throttle
      WHERE COALESCE(last_attempt_at, window_started_at) < ${before}
        AND (locked_until IS NULL OR locked_until < ${before})
    `.catch(normalizePostgresError);
  }

  async createSecurityEvent(event: SecurityEventCreateDb) {
    const row = {
      ...event,
      actor_user_id: event.actor_user_id ?? null,
      target_token_id: event.target_token_id ?? null
    };
    await this.sql`
      INSERT INTO auth_security_event ${this.sql(row)}
    `.catch(normalizePostgresError);
  }

  async linkSecurityEvent(
    eventId: string,
    to: { workspaceId?: string | undefined; userId: string | null }
  ) {
    if (to.workspaceId !== undefined) {
      await this.sql`
        INSERT INTO security_event_workspace (event_id, workspace_id)
        SELECT ${eventId}, id FROM workspace WHERE id = ${to.workspaceId}
      `.catch(normalizePostgresError);
    } else if (to.userId !== null) {
      await this.sql`
        INSERT INTO security_event_workspace (event_id, workspace_id)
        SELECT DISTINCT ${eventId}, workspace_id FROM member_grant WHERE user_id = ${to.userId}
      `.catch(normalizePostgresError);
    }
    const rows = await this.sql<{ workspace_id: string }[]>`
      SELECT workspace_id FROM security_event_workspace WHERE event_id = ${eventId}
    `.catch(normalizePostgresError);
    return rows.map(row => row.workspace_id);
  }

  async listSecurityEvents() {
    const rows = await this.sql<SecurityEventDb[]>`
      SELECT * FROM auth_security_event ORDER BY occurred_at, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async deleteSecurityEventsBefore(before: Date) {
    await this.sql`
      DELETE FROM auth_security_event WHERE occurred_at < ${before}
    `.catch(normalizePostgresError);
  }

  async createInvite(invite: InviteDb) {
    await this.sql`
      INSERT INTO auth_invite ${this.sql({
        ...invite,
        roles: JSON.stringify(invite.roles),
        scoped_roles: JSON.stringify(invite.scoped_roles)
      })}
    `.catch(normalizePostgresError);
  }

  async getInvite(id: string) {
    const rows = await this.sql<InviteRow[]>`
      SELECT * FROM auth_invite WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapInvite(rows[0]) : null;
  }

  async getInviteByTokenHash(tokenHash: string) {
    const rows = await this.sql<InviteRow[]>`
      SELECT * FROM auth_invite WHERE token_hash = ${tokenHash}
    `.catch(normalizePostgresError);
    return rows[0] ? mapInvite(rows[0]) : null;
  }

  async getPendingInvite(workspaceId: string, email: string) {
    const rows = await this.sql<InviteRow[]>`
      SELECT * FROM auth_invite
      WHERE workspace_id = ${workspaceId} AND email = ${email} AND status = 'pending'
    `.catch(normalizePostgresError);
    return rows[0] ? mapInvite(rows[0]) : null;
  }

  async listOpenInvites(workspaceId: string) {
    const rows = await this.sql<InviteRow[]>`
      SELECT * FROM auth_invite
      WHERE workspace_id = ${workspaceId} AND supplier_id IS NULL
        AND status IN ('pending', 'declined')
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(mapInvite);
  }

  async listSupplierInvites(supplierId: string) {
    const rows = await this.sql<InviteRow[]>`
      SELECT * FROM auth_invite
      WHERE supplier_id = ${supplierId} AND status IN ('pending', 'declined')
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(mapInvite);
  }

  async updateInvite(id: string, changes: InviteDbUpdate) {
    const defined = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined)
    );
    if (Object.keys(defined).length === 0) return;
    await this.sql`
      UPDATE auth_invite SET ${this.sql(defined)} WHERE id = ${id}
    `.catch(normalizePostgresError);
  }

  async closeInvite(id: string, status: InviteStatus, from: InviteStatus[] = ['pending']) {
    const rows = await this.sql`
      UPDATE auth_invite SET status = ${status}
      WHERE id = ${id} AND status IN ${this.sql(from)}
      RETURNING id
    `.catch(normalizePostgresError);
    return rows.length === 1;
  }

  async deleteInvitesExpiredBefore(before: Date) {
    await this.sql`
      DELETE FROM auth_invite WHERE expires_at < ${before}
    `.catch(normalizePostgresError);
  }

  async createPasswordReset(reset: PasswordResetDb) {
    await this.sql`
      INSERT INTO auth_password_reset ${this.sql(reset)}
    `.catch(normalizePostgresError);
  }

  async getPasswordResetByTokenHash(tokenHash: string) {
    const rows = await this.sql<PasswordResetDb[]>`
      SELECT * FROM auth_password_reset WHERE token_hash = ${tokenHash}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async consumePasswordReset(id: string, at: Date) {
    const rows = await this.sql`
      UPDATE auth_password_reset SET consumed_at = ${at}
      WHERE id = ${id} AND consumed_at IS NULL
      RETURNING id
    `.catch(normalizePostgresError);
    return rows.length === 1;
  }

  async consumeUserPasswordResets(userId: string, at: Date) {
    await this.sql`
      UPDATE auth_password_reset SET consumed_at = ${at}
      WHERE user_id = ${userId} AND consumed_at IS NULL
    `.catch(normalizePostgresError);
  }

  async deletePasswordResetsExpiredBefore(before: Date) {
    await this.sql`
      DELETE FROM auth_password_reset WHERE expires_at < ${before}
    `.catch(normalizePostgresError);
  }
}
