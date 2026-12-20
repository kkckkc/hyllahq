import { rm } from 'node:fs/promises';
import postgres from 'postgres';
import type { DbConfig } from '../config';
import { migrationTables, migrationViews } from './migrate';

/**
 * Deletes all data. Only this application's tables are dropped on PostgreSQL: those its migrations
 * create, so the list never falls behind the schema.
 */
export const resetDatabase = async (config: DbConfig) => {
  if (config.driver === 'sqlite') {
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(`${config.path}${suffix}`, { force: true });
    }
    return;
  }

  const sql = postgres(config.url, { onnotice: () => {} });
  try {
    const views = migrationViews('postgres');
    if (views.length > 0) await sql`DROP VIEW IF EXISTS ${sql(views)}`;
    // All in one statement, so the order of the foreign keys between them does not matter
    await sql`DROP TABLE IF EXISTS ${sql(migrationTables('postgres'))}`;
  } finally {
    await sql.end();
  }
};
