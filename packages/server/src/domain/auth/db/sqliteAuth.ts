import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

const toDate = (value: unknown) => (value == null ? null : new Date(value as string));

const mapUser = (row: Record<string, unknown>): UserDbResult => ({
  ...(row as UserDbResult),
  is_active: row['is_active'] === 1,
  is_admin: row['is_admin'] === 1,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string),
  last_login_at: toDate(row['last_login_at'])
});

const mapIdentity = (row: Record<string, unknown>): IdentityDb => ({
  ...(row as IdentityDb),
  created_at: new Date(row['created_at'] as string)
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

const mapInvite = (row: Record<string, unknown>): InviteDb => ({
  ...(row as InviteDb),
  roles: JSON.parse(row['roles'] as string),
  scoped_roles: JSON.parse(row['scoped_roles'] as string),
  created_at: new Date(row['created_at'] as string),
  expires_at: new Date(row['expires_at'] as string),
  sent_at: toDate(row['sent_at']),
  send_failed: row['send_failed'] === 1
});

const mapReset = (row: Record<string, unknown>): PasswordResetDb => ({
  ...(row as PasswordResetDb),
  created_at: new Date(row['created_at'] as string),
  expires_at: new Date(row['expires_at'] as string),
  consumed_at: toDate(row['consumed_at'])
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

  async getIdentity(issuer: string, subject: string) {
    return this.get(
      'SELECT * FROM auth_identity WHERE issuer = ? AND subject = ?',
      [issuer, subject],
      mapIdentity
    );
  }

  async createIdentity(identity: IdentityDb) {
    this.run(
      'INSERT INTO auth_identity (issuer, subject, user_id, created_at) VALUES (?, ?, ?, ?)',
      [identity.issuer, identity.subject, identity.user_id, identity.created_at.toISOString()]
    );
  }

  async listUserIdentities(userId: string) {
    return this.all(
      'SELECT * FROM auth_identity WHERE user_id = ? ORDER BY issuer',
      [userId],
      mapIdentity
    );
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

  async linkSecurityEvent(
    eventId: string,
    to: { workspaceId?: string | undefined; userId: string | null }
  ) {
    if (to.workspaceId !== undefined) {
      this.run(
        `INSERT INTO security_event_workspace (event_id, workspace_id)
         SELECT ?, id FROM workspace WHERE id = ?`,
        [eventId, to.workspaceId]
      );
    } else if (to.userId !== null) {
      this.run(
        `INSERT INTO security_event_workspace (event_id, workspace_id)
         SELECT DISTINCT ?, workspace_id FROM member_grant WHERE user_id = ?`,
        [eventId, to.userId]
      );
    }
    return this.all(
      'SELECT workspace_id FROM security_event_workspace WHERE event_id = ?',
      [eventId],
      row => row['workspace_id'] as string
    );
  }

  async listSecurityEvents() {
    return this.all('SELECT * FROM auth_security_event ORDER BY occurred_at, id', [], mapEvent);
  }

  async deleteSecurityEventsBefore(before: Date) {
    this.run('DELETE FROM auth_security_event WHERE occurred_at < ?', [before.toISOString()]);
  }

  async createInvite(invite: InviteDb) {
    this.run(
      `INSERT INTO auth_invite (id, workspace_id, email, roles, scoped_roles, token_hash, status,
         invited_by, created_at, expires_at, sent_at, send_failed, supplier_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invite.id,
        invite.workspace_id,
        invite.email,
        JSON.stringify(invite.roles),
        JSON.stringify(invite.scoped_roles),
        invite.token_hash,
        invite.status,
        invite.invited_by,
        invite.created_at.toISOString(),
        invite.expires_at.toISOString(),
        invite.sent_at?.toISOString() ?? null,
        invite.send_failed ? 1 : 0,
        invite.supplier_id
      ]
    );
  }

  async getInvite(id: string) {
    return this.get('SELECT * FROM auth_invite WHERE id = ?', [id], mapInvite);
  }

  async getInviteByTokenHash(tokenHash: string) {
    return this.get('SELECT * FROM auth_invite WHERE token_hash = ?', [tokenHash], mapInvite);
  }

  async getPendingInvite(workspaceId: string, email: string) {
    return this.get(
      `SELECT * FROM auth_invite WHERE workspace_id = ? AND email = ? AND status = 'pending'`,
      [workspaceId, email],
      mapInvite
    );
  }

  async listOpenInvites(workspaceId: string) {
    return this.all(
      `SELECT * FROM auth_invite
       WHERE workspace_id = ? AND supplier_id IS NULL AND status IN ('pending', 'declined')
       ORDER BY created_at, id`,
      [workspaceId],
      mapInvite
    );
  }

  async listSupplierInvites(supplierId: string) {
    return this.all(
      `SELECT * FROM auth_invite WHERE supplier_id = ? AND status IN ('pending', 'declined')
       ORDER BY created_at, id`,
      [supplierId],
      mapInvite
    );
  }

  async updateInvite(id: string, changes: InviteDbUpdate) {
    const columns = Object.entries(changes).filter(([, value]) => value !== undefined);
    if (columns.length === 0) return;
    const values = columns.map(([, value]) => {
      if (value instanceof Date) return value.toISOString();
      return typeof value === 'boolean' ? (value ? 1 : 0) : value;
    });
    this.run(
      `UPDATE auth_invite SET ${columns.map(([column]) => `${column} = ?`).join(', ')} WHERE id = ?`,
      [...values, id]
    );
  }

  async closeInvite(id: string, status: InviteStatus, from: InviteStatus[] = ['pending']) {
    const result = this.run(
      `UPDATE auth_invite SET status = ?
       WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`,
      [status, id, ...from]
    );
    return result.changes === 1;
  }

  async deleteInvitesExpiredBefore(before: Date) {
    this.run('DELETE FROM auth_invite WHERE expires_at < ?', [before.toISOString()]);
  }

  async createPasswordReset(reset: PasswordResetDb) {
    this.run(
      `INSERT INTO auth_password_reset (id, user_id, token_hash, created_at, expires_at, consumed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        reset.id,
        reset.user_id,
        reset.token_hash,
        reset.created_at.toISOString(),
        reset.expires_at.toISOString(),
        reset.consumed_at?.toISOString() ?? null
      ]
    );
  }

  async getPasswordResetByTokenHash(tokenHash: string) {
    return this.get(
      'SELECT * FROM auth_password_reset WHERE token_hash = ?',
      [tokenHash],
      mapReset
    );
  }

  async consumePasswordReset(id: string, at: Date) {
    const result = this.run(
      'UPDATE auth_password_reset SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
      [at.toISOString(), id]
    );
    return result.changes === 1;
  }

  async consumeUserPasswordResets(userId: string, at: Date) {
    this.run(
      'UPDATE auth_password_reset SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL',
      [at.toISOString(), userId]
    );
  }

  async deletePasswordResetsExpiredBefore(before: Date) {
    this.run('DELETE FROM auth_password_reset WHERE expires_at < ?', [before.toISOString()]);
  }
}
