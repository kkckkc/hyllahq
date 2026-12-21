import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import type { DatabaseAdapter } from '../database';
import { createDatabase } from '../factory';
import { createSqliteDatabase, migratedSqliteImage } from '../sqliteDatabase';
import {
  createPostgresDatabase,
  resetPostgresDatabase,
  testDatabaseName,
  withDatabaseName
} from './postgresTemplate';

export type TestDatabase = {
  db: DatabaseAdapter;
  dispose: () => Promise<void>;
  postgresConnection?: { url: string; schema?: string };
};

/** Migrated once per test file (Vitest isolates modules), then copied for each test. */
let sqliteImage: Buffer | undefined;

/** Clones that no test is using. Vitest isolates modules, so each test file has its own. */
const idle: string[] = [];

/** An empty database made from the template: a reused clone, reset, or a new one. */
const acquireClone = async (url: string, template: string) => {
  const reused = idle.pop();
  if (reused) {
    await resetPostgresDatabase(url, reused);
    return reused;
  }
  const name = testDatabaseName(template);
  await createPostgresDatabase(url, name, template);
  return name;
};

/**
 * Tests in a file take turns using one database, cloned from the template the global setup migrated
 * once, and reset between them. The global setup drops the clones when the run ends.
 * Without a template (global setup not run) each test falls back to a fresh schema.
 */
export const createPostgresTestDatabase = async (url: string): Promise<TestDatabase> => {
  const template = process.env['TEST_DATABASE_TEMPLATE'];

  if (template) {
    const name = await acquireClone(url, template);
    const postgresConnection = { url: withDatabaseName(url, name) };
    const db = await createDatabase({ driver: 'postgres', url: postgresConnection.url });
    return {
      db,
      postgresConnection,
      dispose: async () => {
        await db.core.close();
        idle.push(name);
      }
    };
  }

  const name = `test_${randomUUID().replaceAll('-', '')}`;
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
 * An empty, migrated database for a `*.db.test.ts` file: in-memory SQLite, or a PostgreSQL clone
 * when `TEST_DB_DRIVER=postgres` (needs `TEST_DATABASE_URL`). Closing it frees the clone for reuse.
 */
export const createTestDatabase = async (): Promise<DatabaseAdapter> => {
  if (process.env['TEST_DB_DRIVER'] !== 'postgres') {
    sqliteImage ??= migratedSqliteImage();
    return createSqliteDatabase(':memory:', sqliteImage);
  }

  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL is required when TEST_DB_DRIVER=postgres');

  const { db, dispose } = await createPostgresTestDatabase(url);
  return { ...db, core: { ...db.core, close: dispose } };
};

/**
 * Like {@link createTestDatabase}, for tests that all start from the same seeded data. On SQLite the
 * seed runs once per test file and later calls open a copy of the result; on PostgreSQL it runs
 * every time.
 */
export const seededTestDatabase = (seed: (db: DatabaseAdapter) => Promise<void>) => {
  let seeded: Buffer | undefined;
  return async (): Promise<DatabaseAdapter> => {
    if (process.env['TEST_DB_DRIVER'] === 'postgres') {
      const db = await createTestDatabase();
      await seed(db);
      return db;
    }
    if (seeded) return createSqliteDatabase(':memory:', seeded);
    sqliteImage ??= migratedSqliteImage();
    const db = createSqliteDatabase(':memory:', sqliteImage);
    await seed(db);
    seeded = db.serialize();
    return db;
  };
};
