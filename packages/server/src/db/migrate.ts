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

export const runSqliteMigrations = (db: Database) => {
  // The write lock is held throughout, so processes starting in parallel apply each one once
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      )
    `);
    const rows = db.prepare('SELECT version FROM schema_migrations').all() as { version: string }[];
    const applied = new Set(rows.map(row => row.version));

    for (const { version, sql } of readMigrations('sqlite')) {
      if (applied.has(version)) continue;
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        version,
        new Date().toISOString()
      );
      logger.info(`Applied: ${version}`);
    }
  }).immediate();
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
