import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Database } from 'better-sqlite3';
import type postgres from 'postgres';
import { createLogger } from '../utils/logger';

const logger = createLogger('migrations');

const migrationsDir = join(import.meta.dirname, 'migrations');

/** Migrations are files named NNN_name.{sqlite,postgres}.sql, applied in name order. */
const readMigrations = (driver: 'sqlite' | 'postgres') => {
  const suffix = `.${driver}.sql`;
  return readdirSync(migrationsDir)
    .filter(file => file.endsWith(suffix))
    .sort()
    .map(file => ({
      version: file.slice(0, -suffix.length),
      sql: readFileSync(join(migrationsDir, file), 'utf8')
    }));
};

/** Every table the migrations create, so a reset drops exactly this application's tables. */
export const migrationTables = (driver: 'sqlite' | 'postgres') => [
  ...new Set([
    ...readMigrations(driver).flatMap(({ sql }) =>
      [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)/gi)].map(match =>
        match[1]!.toLowerCase()
      )
    ),
    'schema_migrations'
  ])
];

/** Every view the migrations create; dropped before the tables they read from. */
export const migrationViews = (driver: 'sqlite' | 'postgres') => [
  ...new Set(
    readMigrations(driver).flatMap(({ sql }) =>
      [...sql.matchAll(/CREATE VIEW (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)/gi)].map(match =>
        match[1]!.toLowerCase()
      )
    )
  )
];

/**
 * A SQLite migration that rebuilds a table other tables refer to must run with foreign keys off,
 * which cannot be changed inside a transaction. Such a migration starts with this line.
 */
const FOREIGN_KEYS_OFF = '-- migrate: foreign keys off';

const appliedSqliteVersions = (db: Database) => {
  try {
    const rows = db.prepare('SELECT version FROM schema_migrations').all() as {
      version: string;
    }[];
    return new Set(rows.map(row => row.version));
  } catch {
    return new Set<string>();
  }
};

export const runSqliteMigrations = (db: Database) => {
  const migrations = readMigrations('sqlite');
  const applied = appliedSqliteVersions(db);
  const needsForeignKeysOff = migrations.some(
    ({ version, sql }) => !applied.has(version) && sql.startsWith(FOREIGN_KEYS_OFF)
  );
  const foreignKeysWereOn = db.pragma('foreign_keys', { simple: true }) === 1;
  if (needsForeignKeysOff) db.pragma('foreign_keys = OFF');

  try {
    // The write lock is held throughout, so processes starting in parallel apply each one once
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version    TEXT PRIMARY KEY,
          applied_at TEXT NOT NULL
        )
      `);
      const rows = db.prepare('SELECT version FROM schema_migrations').all() as {
        version: string;
      }[];
      const done = new Set(rows.map(row => row.version));

      for (const { version, sql } of migrations) {
        if (done.has(version)) continue;
        db.exec(sql);
        db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
          version,
          new Date().toISOString()
        );
        logger.info(`Applied: ${version}`);
      }
      if (needsForeignKeysOff) {
        const [violation] = db.pragma('foreign_key_check') as {
          table: string;
          rowid: number | null;
          parent: string;
        }[];
        if (violation) {
          const row = violation.rowid === null ? '' : ` rowid ${violation.rowid}`;
          throw new Error(
            `A migration left a broken foreign key in ${violation.table}${row} referencing ${violation.parent}`
          );
        }
      }
    }).immediate();
  } finally {
    if (needsForeignKeysOff && foreignKeysWereOn) db.pragma('foreign_keys = ON');
  }
};

export const runPostgresMigrations = async (client: postgres.Sql) => {
  await client.begin(async sql => {
    // Held until commit, so processes starting in parallel apply each migration once
    await sql`SELECT pg_advisory_xact_lock(hashtext('hyllahq.migrations'))`;
    await sql`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    TEXT        PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL
      )
    `;
    const rows = await sql<{ version: string }[]>`SELECT version FROM schema_migrations`;
    const applied = new Set(rows.map(row => row.version));

    for (const migration of readMigrations('postgres')) {
      if (applied.has(migration.version)) continue;
      await sql.unsafe(migration.sql);
      await sql`
        INSERT INTO schema_migrations (version, applied_at) VALUES (${migration.version}, NOW())
      `;
      logger.info(`Applied: ${migration.version}`);
    }
  });
};
