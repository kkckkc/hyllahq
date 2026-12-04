import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { AuthDatabase, RefreshSessionDb, UserDbCreate, UserDbResult } from './authDatabase';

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

export class SqliteAuthDatabase extends SqliteDatabaseBase implements AuthDatabase {
  async countUsers() {
    return this.get<{ count: number }>('SELECT COUNT(*) AS count FROM app_user')!.count;
  }

  async createUser(user: UserDbCreate) {
    this.run(
      `INSERT INTO app_user (id, username, email, display_name, auth_provider, password_hash,
         is_active, is_admin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        user.updated_at.toISOString()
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

  async createRefreshSession(session: RefreshSessionDb) {
    this.run(
      `INSERT INTO auth_refresh_session (id, family_id, user_id, token_hash, issued_at,
         expires_at, consumed_at, replaced_by, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        session.id,
        session.family_id,
        session.user_id,
        session.token_hash,
        session.issued_at.toISOString(),
        session.expires_at.toISOString(),
        session.consumed_at?.toISOString() ?? null,
        session.replaced_by,
        session.revoked_at?.toISOString() ?? null
      ]
    );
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
}
