import type { Database } from 'better-sqlite3';
import { DatabaseError, type NormalizedDbErrorCode } from './databaseError';

// better-sqlite3 reports extended result codes as strings, e.g. SQLITE_CONSTRAINT_UNIQUE
const ERROR_CODES: [prefix: string, code: NormalizedDbErrorCode][] = [
  ['SQLITE_CONSTRAINT_UNIQUE', 'unique'],
  ['SQLITE_CONSTRAINT_PRIMARYKEY', 'unique'],
  ['SQLITE_CONSTRAINT_FOREIGNKEY', 'foreign'],
  ['SQLITE_CONSTRAINT_CHECK', 'check'],
  ['SQLITE_CONSTRAINT_NOTNULL', 'notnull'],
  ['SQLITE_BUSY', 'deadlock'],
  ['SQLITE_LOCKED', 'deadlock'],
  ['SQLITE_FULL', 'disk_full'],
  ['SQLITE_IOERR', 'connection'],
  ['SQLITE_CANTOPEN', 'connection']
];

export const normalizeSqliteError = (error: unknown): never => {
  const sqliteCode = String((error as { code?: unknown } | null)?.code ?? '');
  const code = ERROR_CODES.find(([prefix]) => sqliteCode.startsWith(prefix))?.[1] ?? 'unknown';
  throw new DatabaseError(code, `Database operation failed (${code})`, error);
};

export class SqliteDatabaseBase {
  constructor(protected readonly db: Database) {}

  protected get<T>(
    sql: string,
    params: unknown[] = [],
    map?: (row: Record<string, unknown>) => T
  ): T | null {
    try {
      const row = this.db.prepare(sql).get(...params) as Record<string, unknown> | undefined;
      if (!row) return null;
      return map ? map(row) : (row as T);
    } catch (error) {
      return normalizeSqliteError(error);
    }
  }

  protected all<T>(sql: string, params: unknown[], map: (row: Record<string, unknown>) => T): T[] {
    try {
      return (this.db.prepare(sql).all(...params) as Record<string, unknown>[]).map(map);
    } catch (error) {
      return normalizeSqliteError(error);
    }
  }

  protected run(sql: string, params: unknown[] = []) {
    try {
      return this.db.prepare(sql).run(...params);
    } catch (error) {
      return normalizeSqliteError(error);
    }
  }
}
