import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import type { DatabaseAdapter } from '../database';
import { createDatabase } from '../factory';

type TestDatabase = { db: DatabaseAdapter; dispose: () => Promise<void> };

const postgresUrl = process.env['TEST_DATABASE_URL'];

// Never let CI pass without having covered PostgreSQL
if (process.env['CI'] && !postgresUrl) throw new Error('TEST_DATABASE_URL must be set in CI');

const createSqlite = async (): Promise<TestDatabase> => {
  const db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  return { db, dispose: () => db.core.close() };
};

/** Each test database lives in its own schema, so existing data is left alone. */
const createPostgres = async (): Promise<TestDatabase> => {
  const url = postgresUrl!;
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = postgres(url, { onnotice: () => {} });
  await admin`CREATE SCHEMA ${admin(schema)}`;
  const db = await createDatabase({ driver: 'postgres', url, schema });

  return {
    db,
    dispose: async () => {
      await db.core.close();
      await admin`DROP SCHEMA ${admin(schema)} CASCADE`;
      await admin.end();
    }
  };
};

export const databases = [
  { driver: 'sqlite', create: createSqlite, skip: false },
  { driver: 'postgres', create: createPostgres, skip: !postgresUrl }
];
