import Database from 'better-sqlite3';
import postgres from 'postgres';
import type { DbConfig } from '../../config';

export type Row = Record<string, unknown>;

/**
 * Writes rows straight into a migrated database. Going through the services would take hours for a
 * large catalog. The `json` columns are given as values and stored as each driver stores JSON.
 */
export type BulkWriter = {
  insert: (table: string, rows: readonly Row[], json?: readonly string[]) => Promise<void>;
  /** Gathers planner statistics, which autovacuum does in a PostgreSQL that has been running. */
  analyze: () => Promise<void>;
  close: () => Promise<void>;
};

const createSqliteWriter = (path: string): BulkWriter => {
  const db = new Database(path);
  return {
    insert: async (table, rows, json = []) => {
      const [first] = rows;
      if (first === undefined) return;
      const columns = Object.keys(first);
      const statement = db.prepare(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
      );
      db.transaction(() => {
        for (const row of rows) {
          statement.run(
            ...columns.map(column =>
              json.includes(column) && row[column] !== null
                ? JSON.stringify(row[column])
                : row[column]
            )
          );
        }
      })();
    },
    // A SQLite database in use is left as the server leaves it
    analyze: async () => {},
    close: async () => {
      db.close();
    }
  };
};

const createPostgresWriter = (url: string, schema: string | undefined): BulkWriter => {
  const sql = postgres(url, {
    max: 1,
    onnotice: () => {},
    ...(schema ? { connection: { search_path: schema } } : {})
  });
  return {
    insert: async (table, rows) => {
      const [first] = rows;
      if (first === undefined) return;
      const columns = Object.keys(first).join(', ');
      // One parameter for the whole batch; the row type of the table gives each column its type
      await sql.unsafe(
        `INSERT INTO ${table} (${columns})
         SELECT ${columns} FROM jsonb_populate_recordset(NULL::${table}, $1::text::jsonb)`,
        [JSON.stringify(rows)]
      );
    },
    analyze: async () => {
      await sql.unsafe('ANALYZE');
    },
    close: async () => {
      await sql.end();
    }
  };
};

export const createBulkWriter = (config: DbConfig): BulkWriter =>
  config.driver === 'sqlite'
    ? createSqliteWriter(config.path)
    : createPostgresWriter(config.url, config.schema);
