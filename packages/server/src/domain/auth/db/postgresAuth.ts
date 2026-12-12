import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AuthDatabase,
  RefreshSessionDb,
  SecurityEventCreateDb,
  SecurityEventDb,
  ThrottleDb,
  UserDbCreate,
  UserDbResult,
  UserDbUpdate
} from './authDatabase';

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
}
