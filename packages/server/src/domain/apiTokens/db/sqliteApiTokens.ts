import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type ApiTokenDb,
  type ApiTokensDatabase,
  USE_RECORD_INTERVAL_MS
} from './apiTokensDatabase';

const toDate = (value: unknown) => (value === null ? null : new Date(value as string));

const mapToken = (row: Record<string, unknown>): ApiTokenDb => ({
  ...(row as ApiTokenDb),
  capabilities: JSON.parse(row['capabilities'] as string) as string[],
  catalogs: JSON.parse(row['catalogs'] as string) as string[],
  locales: JSON.parse(row['locales'] as string) as string[],
  attribute_groups: JSON.parse(row['attribute_groups'] as string) as string[],
  propose_only: row['propose_only'] === 1,
  created_at: new Date(row['created_at'] as string),
  expires_at: toDate(row['expires_at']),
  last_used_at: toDate(row['last_used_at']),
  revoked_at: toDate(row['revoked_at'])
});

export class SqliteApiTokensDatabase extends SqliteDatabaseBase implements ApiTokensDatabase {
  async createToken(token: ApiTokenDb) {
    this.run(
      `INSERT INTO api_token (id, user_id, workspace_id, name, token_hash, prefix, capabilities,
                              catalogs, locales, attribute_groups, created_at, expires_at,
                              last_used_at, last_used_ip, revoked_at, created_by, propose_only)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        token.id,
        token.user_id,
        token.workspace_id,
        token.name,
        token.token_hash,
        token.prefix,
        JSON.stringify(token.capabilities),
        JSON.stringify(token.catalogs),
        JSON.stringify(token.locales),
        JSON.stringify(token.attribute_groups),
        token.created_at.toISOString(),
        token.expires_at?.toISOString() ?? null,
        token.last_used_at?.toISOString() ?? null,
        token.last_used_ip,
        token.revoked_at?.toISOString() ?? null,
        token.created_by,
        Number(token.propose_only)
      ]
    );
  }

  async getTokenByHash(hash: string) {
    return this.get('SELECT * FROM api_token WHERE token_hash = ?', [hash], mapToken);
  }

  async getToken(id: string) {
    return this.get('SELECT * FROM api_token WHERE id = ?', [id], mapToken);
  }

  async listUserTokens(userId: string) {
    return this.all(
      'SELECT * FROM api_token WHERE user_id = ? ORDER BY created_at DESC, id',
      [userId],
      mapToken
    );
  }

  async revokeToken(id: string, at: Date) {
    const result = this.run(
      'UPDATE api_token SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
      [at.toISOString(), id]
    );
    return result.changes === 1;
  }

  async recordUse(id: string, at: Date, ip: string | null) {
    const cutoff = new Date(at.getTime() - USE_RECORD_INTERVAL_MS);
    const result = this.run(
      `UPDATE api_token SET last_used_at = ?, last_used_ip = ?
       WHERE id = ? AND (last_used_at IS NULL OR last_used_at <= ?)`,
      [at.toISOString(), ip, id, cutoff.toISOString()]
    );
    return result.changes === 1;
  }

  async addTokenIp(id: string, ip: string, at: Date) {
    const added = this.run(
      `INSERT INTO api_token_ip (token_id, ip, first_seen_at) VALUES (?, ?, ?)
       ON CONFLICT DO NOTHING`,
      [id, ip, at.toISOString()]
    );
    if (added.changes === 0) return 'known';
    const { count } = this.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM api_token_ip WHERE token_id = ?',
      [id]
    )!;
    return count > 1 ? 'new' : 'first';
  }
}
