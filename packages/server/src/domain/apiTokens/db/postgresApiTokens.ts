import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import {
  type ApiTokenDb,
  type ApiTokensDatabase,
  USE_RECORD_INTERVAL_MS
} from './apiTokensDatabase';

type Row = Omit<ApiTokenDb, 'capabilities' | 'catalogs' | 'locales' | 'attribute_groups'> & {
  capabilities: string;
  catalogs: string;
  locales: string;
  attribute_groups: string;
};

const toToken = (row: Row): ApiTokenDb => ({
  ...row,
  capabilities: JSON.parse(row.capabilities) as string[],
  catalogs: JSON.parse(row.catalogs) as string[],
  locales: JSON.parse(row.locales) as string[],
  attribute_groups: JSON.parse(row.attribute_groups) as string[]
});

export class PostgresApiTokensDatabase extends PostgresDatabaseBase implements ApiTokensDatabase {
  async createToken(token: ApiTokenDb) {
    await this.sql`
      INSERT INTO api_token ${this.sql({
        ...token,
        capabilities: JSON.stringify(token.capabilities),
        catalogs: JSON.stringify(token.catalogs),
        locales: JSON.stringify(token.locales),
        attribute_groups: JSON.stringify(token.attribute_groups)
      })}
    `.catch(normalizePostgresError);
  }

  async getTokenByHash(hash: string) {
    const rows = await this.sql<Row[]>`
      SELECT * FROM api_token WHERE token_hash = ${hash}
    `.catch(normalizePostgresError);
    return rows[0] ? toToken(rows[0]) : null;
  }

  async getToken(id: string) {
    const rows = await this.sql<Row[]>`
      SELECT * FROM api_token WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? toToken(rows[0]) : null;
  }

  async listUserTokens(userId: string) {
    const rows = await this.sql<Row[]>`
      SELECT * FROM api_token WHERE user_id = ${userId} ORDER BY created_at DESC, id
    `.catch(normalizePostgresError);
    return rows.map(toToken);
  }

  async revokeToken(id: string, at: Date) {
    const result = await this.sql`
      UPDATE api_token SET revoked_at = ${at} WHERE id = ${id} AND revoked_at IS NULL
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async recordUse(id: string, at: Date, ip: string | null) {
    const cutoff = new Date(at.getTime() - USE_RECORD_INTERVAL_MS);
    const result = await this.sql`
      UPDATE api_token SET last_used_at = ${at}, last_used_ip = ${ip}
      WHERE id = ${id} AND (last_used_at IS NULL OR last_used_at <= ${cutoff})
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async addTokenIp(id: string, ip: string, at: Date) {
    const added = await this.sql`
      INSERT INTO api_token_ip (token_id, ip, first_seen_at) VALUES (${id}, ${ip}, ${at})
      ON CONFLICT DO NOTHING
    `.catch(normalizePostgresError);
    if (added.count === 0) return 'known';
    const rows = await this.sql<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM api_token_ip WHERE token_id = ${id}
    `.catch(normalizePostgresError);
    return rows[0]!.count > 1 ? 'new' : 'first';
  }
}
