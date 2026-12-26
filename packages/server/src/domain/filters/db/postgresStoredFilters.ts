import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import {
  OLD_FORM,
  type StoredFilterDb,
  type StoredFilterKind,
  type StoredFiltersDatabase,
  storedFilterColumns
} from './storedFiltersDatabase';

export class PostgresStoredFiltersDatabase
  extends PostgresDatabaseBase
  implements StoredFiltersDatabase
{
  async listOld(kind: StoredFilterKind) {
    const { table, column, always, newForm } = storedFilterColumns[kind];
    const text = this.sql`${this.sql(column)}::text`;
    const rows = await this.sql<StoredFilterDb[]>`
      SELECT workspace_id, id, ${text} AS value FROM ${this.sql(table)}
      WHERE ${text} NOT LIKE ${newForm} ${always ? this.sql`` : this.sql`AND ${text} LIKE ${OLD_FORM}`}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async replace(kind: StoredFilterKind, row: StoredFilterDb, value: string) {
    const { table, column } = storedFilterColumns[kind];
    // Some of the columns are JSON and some are text
    const written =
      kind === 'view' || kind === 'category' ? this.sql`${value}::text::jsonb` : this.sql`${value}`;
    const result = await this.sql`
      UPDATE ${this.sql(table)} SET ${this.sql(column)} = ${written}
      WHERE workspace_id = ${row.workspace_id} AND id = ${row.id}
        AND ${this.sql(column)}::text = ${row.value}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
