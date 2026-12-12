import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import type { DatabaseAdapter } from '../database';
import { createDatabase } from '../factory';
import { createPostgresDatabase, dropPostgresDatabase, withDatabaseName } from './postgresTemplate';

export type TestDatabase = {
  db: DatabaseAdapter;
  dispose: () => Promise<void>;
  postgresConnection?: { url: string; schema?: string };
};

/**
 * Each test gets its own database, cloned from the template the global setup migrated once.
 * Without a template (global setup not run) it falls back to a fresh schema.
 */
export const createPostgresTestDatabase = async (url: string): Promise<TestDatabase> => {
  const template = process.env['TEST_DATABASE_TEMPLATE'];
  const name = `test_${randomUUID().replaceAll('-', '')}`;

  if (template) {
    await createPostgresDatabase(url, name, template);
    const postgresConnection = { url: withDatabaseName(url, name) };
    const db = await createDatabase({ driver: 'postgres', url: postgresConnection.url });
    return {
      db,
      postgresConnection,
      dispose: async () => {
        await db.core.close();
        await dropPostgresDatabase(url, name);
      }
    };
  }

  const admin = postgres(url, { onnotice: () => {} });
  await admin`CREATE SCHEMA ${admin(name)}`;
  const postgresConnection = { url, schema: name };
  const db = await createDatabase({ driver: 'postgres', ...postgresConnection });

  return {
    db,
    postgresConnection,
    dispose: async () => {
      await db.core.close();
      await admin`DROP SCHEMA ${admin(name)} CASCADE`;
      await admin.end();
    }
  };
};

/**
 * A fresh, migrated database for a `*.db.test.ts` file: in-memory SQLite, or a PostgreSQL clone
 * when `TEST_DB_DRIVER=postgres` (needs `TEST_DATABASE_URL`). Closing it also drops the clone.
 */
export const createTestDatabase = async (): Promise<DatabaseAdapter> => {
  if (process.env['TEST_DB_DRIVER'] !== 'postgres') {
    return createDatabase({ driver: 'sqlite', path: ':memory:' });
  }

  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL is required when TEST_DB_DRIVER=postgres');

  const { db, dispose } = await createPostgresTestDatabase(url);
  return { ...db, core: { ...db.core, close: dispose } };
};
