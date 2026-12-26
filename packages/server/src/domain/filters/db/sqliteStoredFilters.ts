import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  NEW_FORM,
  OLD_FORM,
  type StoredFilterDb,
  type StoredFilterKind,
  type StoredFiltersDatabase,
  storedFilterColumns
} from './storedFiltersDatabase';

export class SqliteStoredFiltersDatabase
  extends SqliteDatabaseBase
  implements StoredFiltersDatabase
{
  async listOld(kind: StoredFilterKind) {
    const { table, column, always } = storedFilterColumns[kind];
    return this.all(
      `SELECT workspace_id, id, ${column} AS value FROM ${table}
       WHERE ${column} NOT LIKE ? ${always ? '' : `AND ${column} LIKE ?`}`,
      [NEW_FORM, ...(always ? [] : [OLD_FORM])],
      row => ({ ...row }) as unknown as StoredFilterDb
    );
  }

  async replace(kind: StoredFilterKind, row: StoredFilterDb, value: string) {
    const { table, column } = storedFilterColumns[kind];
    return (
      this.run(
        `UPDATE ${table} SET ${column} = ? WHERE workspace_id = ? AND id = ? AND ${column} = ?`,
        [value, row.workspace_id, row.id, row.value]
      ).changes === 1
    );
  }
}
