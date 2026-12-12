import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import type { DatabaseAdapter } from '../database';
import { createDatabase } from '../factory';
import { createPostgresDatabase, dropPostgresDatabase, withDatabaseName } from './postgresTemplate';

type TestDatabase = {
  db: DatabaseAdapter;
  dispose: () => Promise<void>;
  postgresConnection?: { url: string; schema?: string };
};

const postgresUrl = process.env['TEST_DATABASE_URL'];

// Never let CI pass without having covered PostgreSQL
if (process.env['CI'] && !postgresUrl) throw new Error('TEST_DATABASE_URL must be set in CI');

const createSqlite = async (): Promise<TestDatabase> => {
  const db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  return { db, dispose: () => db.core.close() };
};

/**
 * Each test gets its own database, cloned from the template the global setup migrated once.
 * Without a template (global setup not run) it falls back to a fresh schema.
 */
const createPostgres = async (): Promise<TestDatabase> => {
  const url = postgresUrl!;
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

export const databases = [
  { driver: 'sqlite', create: createSqlite, skip: false },
  { driver: 'postgres', create: createPostgres, skip: !postgresUrl }
];
