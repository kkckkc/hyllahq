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
import { installResetFunction } from './resetFunction';

export type TestDatabase = {
  db: DatabaseAdapter;
  dispose: () => Promise<void>;
  postgresConnection?: { url: string; schema?: string };
};

/** Migrated once per test file (Vitest isolates modules), then copied for each test. */
let sqliteImage: Buffer | undefined;

/** Clones that no test is using. Vitest isolates modules, so each test file has its own. */
const idle: string[] = [];

type SeededFixture = {
  idle: string[];
  seed: (db: DatabaseAdapter) => Promise<void>;
};

/**
 * Tests in a file take turns using one database, cloned from the template the global setup migrated
 * once, and reset between them. The global setup drops the clones when the run ends.
 * Without a template (global setup not run) each test falls back to a fresh schema.
 */
export const createPostgresTestDatabase = async (
  url: string,
  fixture?: SeededFixture
): Promise<TestDatabase> => {
  const template = process.env['TEST_DATABASE_TEMPLATE'];

  if (template) {
    const pool = fixture?.idle ?? idle;
    const reused = pool.pop();
    const name = reused ?? testDatabaseName(template);
    if (reused) await resetPostgresDatabase(url, name);
    else await createPostgresDatabase(url, name, template);
    const postgresConnection = { url: withDatabaseName(url, name) };
    const db = await createDatabase({ driver: 'postgres', url: postgresConnection.url });
    if (!reused && fixture) {
      try {
        await fixture.seed(db);
        await installResetFunction(postgresConnection.url);
      } catch (error) {
        await db.core.close();
        throw error;
      }
    }
    return {
      db,
      postgresConnection,
      dispose: async () => {
        await db.core.close();
        pool.push(name);
      }
    };
  }

  const name = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = postgres(url, { onnotice: () => {} });
  await admin`CREATE SCHEMA ${admin(name)}`;
  const postgresConnection = { url, schema: name };
  const db = await createDatabase({ driver: 'postgres', ...postgresConnection });

  const result = {
    db,
    postgresConnection,
    dispose: async () => {
      await db.core.close();
      await admin`DROP SCHEMA ${admin(name)} CASCADE`;
      await admin.end();
    }
  };
  if (fixture) {
    try {
      await fixture.seed(db);
    } catch (error) {
      await result.dispose();
      throw error;
    }
  }
  return result;
};

const openPostgresTestDatabase = async (fixture?: SeededFixture): Promise<DatabaseAdapter> => {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL is required when TEST_DB_DRIVER=postgres');

  const { db, dispose } = await createPostgresTestDatabase(url, fixture);
  return { ...db, core: { ...db.core, close: dispose } };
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

  return openPostgresTestDatabase();
};

/**
 * Like {@link createTestDatabase}, for tests that all start from the same seeded data. On SQLite the
 * seed runs once and later calls open a copy of the result. On PostgreSQL each clone is seeded once
 * and reset to that fixture's snapshot before reuse. Without global setup it seeds each fresh schema.
 */
export const seededTestDatabase = (seed: (db: DatabaseAdapter) => Promise<void>) => {
  let seeded: Buffer | undefined;
  const fixture: SeededFixture = { idle: [], seed };
  return async (): Promise<DatabaseAdapter> => {
    if (process.env['TEST_DB_DRIVER'] === 'postgres') {
      return openPostgresTestDatabase(fixture);
    }
    if (seeded) return createSqliteDatabase(':memory:', seeded);
    sqliteImage ??= migratedSqliteImage();
    const db = createSqliteDatabase(':memory:', sqliteImage);
    try {
      await seed(db);
      seeded = db.serialize();
    } catch (error) {
      await db.core.close();
      throw error;
    }
    return db;
  };
};
