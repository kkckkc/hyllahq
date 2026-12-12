import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

const toDate = (value: unknown) => (value == null ? null : new Date(value as string));

const mapUser = (row: Record<string, unknown>): UserDbResult => ({
  ...(row as UserDbResult),
  is_active: row['is_active'] === 1,
  is_admin: row['is_admin'] === 1,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string),
  last_login_at: toDate(row['last_login_at'])
});

const mapSession = (row: Record<string, unknown>): RefreshSessionDb => ({
  ...(row as RefreshSessionDb),
  issued_at: new Date(row['issued_at'] as string),
  expires_at: new Date(row['expires_at'] as string),
  consumed_at: toDate(row['consumed_at']),
  revoked_at: toDate(row['revoked_at'])
});

const mapThrottle = (row: Record<string, unknown>): ThrottleDb => ({
  ...(row as ThrottleDb),
  window_started_at: new Date(row['window_started_at'] as string),
  last_attempt_at: toDate(row['last_attempt_at']),
  locked_until: toDate(row['locked_until'])
});

const mapEvent = (row: Record<string, unknown>): SecurityEventDb => ({
  ...(row as SecurityEventDb),
  occurred_at: new Date(row['occurred_at'] as string)
});

export class SqliteAuthDatabase extends SqliteDatabaseBase implements AuthDatabase {
  async countUsers() {
    return this.get<{ count: number }>('SELECT COUNT(*) AS count FROM app_user')!.count;
  }

  async createUser(user: UserDbCreate) {
    this.run(
      `INSERT INTO app_user (id, username, email, display_name, auth_provider, password_hash,
         is_active, is_admin, created_at, updated_at, kind, service_workspace_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id,
        user.username,
        user.email,
        user.display_name,
        user.auth_provider,
        user.password_hash,
        user.is_active ? 1 : 0,
        user.is_admin ? 1 : 0,
        user.created_at.toISOString(),
        user.updated_at.toISOString(),
        user.kind ?? 'person',
        user.service_workspace_id ?? null
      ]
    );
    return (await this.getUser(user.id))!;
  }

  async getUser(id: string) {
    return this.get('SELECT * FROM app_user WHERE id = ?', [id], mapUser);
  }

  async getUserByUsername(username: string) {
    return this.get('SELECT * FROM app_user WHERE lower(username) = lower(?)', [username], mapUser);
  }

  async getUserByEmail(email: string) {
    return this.get('SELECT * FROM app_user WHERE lower(email) = lower(?)', [email], mapUser);
  }

  async updateUserLastLogin(id: string, at: Date) {
    this.run('UPDATE app_user SET last_login_at = ? WHERE id = ?', [at.toISOString(), id]);
  }

  async listUsers() {
    return this.all('SELECT * FROM app_user ORDER BY created_at, id', [], mapUser);
  }

  async listServiceAccounts(workspaceId: string) {
    return this.all(
      `SELECT * FROM app_user WHERE kind = 'service' AND service_workspace_id = ?
       ORDER BY created_at, id`,
      [workspaceId],
      mapUser
    );
  }

  async updateUser(id: string, changes: UserDbUpdate, at: Date) {
    const columns = Object.entries(changes).filter(([, value]) => value !== undefined);
    const assignments = columns.map(([column]) => `${column} = ?`);
    const values = columns.map(([, value]) =>
      typeof value === 'boolean' ? (value ? 1 : 0) : value
    );
    this.run(`UPDATE app_user SET ${[...assignments, 'updated_at = ?'].join(', ')} WHERE id = ?`, [
      ...values,
      at.toISOString(),
      id
    ]);
    return this.getUser(id);
  }

  async createRefreshSession(session: RefreshSessionDb) {
    this.run(
      `INSERT INTO auth_refresh_session (id, family_id, user_id, origin, token_hash, issued_at,
         expires_at, consumed_at, replaced_by, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        session.id,
        session.family_id,
        session.user_id,
        session.origin,
        session.token_hash,
        session.issued_at.toISOString(),
        session.expires_at.toISOString(),
        session.consumed_at?.toISOString() ?? null,
        session.replaced_by,
        session.revoked_at?.toISOString() ?? null
      ]
    );
  }

  async getRefreshSessionById(id: string) {
    return this.get('SELECT * FROM auth_refresh_session WHERE id = ?', [id], mapSession);
  }

  async getRefreshSessionByTokenHash(tokenHash: string) {
    return this.get(
      'SELECT * FROM auth_refresh_session WHERE token_hash = ?',
      [tokenHash],
      mapSession
    );
  }

  async consumeRefreshSession(id: string, at: Date, replacedBy: string) {
    const result = this.run(
      `UPDATE auth_refresh_session SET consumed_at = ?, replaced_by = ?
       WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL`,
      [at.toISOString(), replacedBy, id]
    );
    return result.changes === 1;
  }

  async revokeRefreshSessionFamily(familyId: string, at: Date) {
    this.run(
      'UPDATE auth_refresh_session SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL',
      [at.toISOString(), familyId]
    );
  }

  async revokeDevSwitcherRefreshSessions(at: Date) {
    this.run(
      `UPDATE auth_refresh_session SET revoked_at = ?
       WHERE origin = 'dev-switcher' AND revoked_at IS NULL`,
      [at.toISOString()]
    );
  }

  async revokeUserRefreshSessions(userId: string, at: Date) {
    this.run(
      'UPDATE auth_refresh_session SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
      [at.toISOString(), userId]
    );
  }

  async lockThrottle(key: string, now: Date) {
    // The transaction holds the write lock, so the upsert only has to return the row
    return this.get(
      `INSERT INTO auth_throttle (key, failures, lockouts, window_started_at)
       VALUES (?, 0, 0, ?)
       ON CONFLICT (key) DO UPDATE SET key = excluded.key
       RETURNING *`,
      [key, now.toISOString()],
      mapThrottle
    )!;
  }

  async saveThrottle(throttle: ThrottleDb) {
    this.run(
      `UPDATE auth_throttle SET failures = ?, lockouts = ?, window_started_at = ?,
         last_attempt_at = ?, locked_until = ?
       WHERE key = ?`,
      [
        throttle.failures,
        throttle.lockouts,
        throttle.window_started_at.toISOString(),
        throttle.last_attempt_at?.toISOString() ?? null,
        throttle.locked_until?.toISOString() ?? null,
        throttle.key
      ]
    );
  }

  async deleteThrottle(key: string) {
    this.run('DELETE FROM auth_throttle WHERE key = ?', [key]);
  }

  async deleteStaleThrottles(before: Date) {
    this.run(
      `DELETE FROM auth_throttle
       WHERE COALESCE(last_attempt_at, window_started_at) < ?
         AND (locked_until IS NULL OR locked_until < ?)`,
      [before.toISOString(), before.toISOString()]
    );
  }

  async createSecurityEvent(event: SecurityEventCreateDb) {
    this.run(
      `INSERT INTO auth_security_event (id, occurred_at, type, username, user_id, client_ip,
         actor_user_id, target_token_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        event.id,
        event.occurred_at.toISOString(),
        event.type,
        event.username,
        event.user_id,
        event.client_ip,
        event.actor_user_id ?? null,
        event.target_token_id ?? null
      ]
    );
  }

  async listSecurityEvents() {
    return this.all('SELECT * FROM auth_security_event ORDER BY occurred_at, id', [], mapEvent);
  }

  async deleteSecurityEventsBefore(before: Date) {
    this.run('DELETE FROM auth_security_event WHERE occurred_at < ?', [before.toISOString()]);
  }
}
