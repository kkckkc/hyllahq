import { createDatabase } from '../factory';
import { createPostgresTestDatabase, type TestDatabase } from './createTestDatabase';

const postgresUrl = process.env['TEST_DATABASE_URL'];

// Never let CI pass without having covered PostgreSQL
if (process.env['CI'] && !postgresUrl) throw new Error('TEST_DATABASE_URL must be set in CI');

const createSqlite = async (): Promise<TestDatabase> => {
  const db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
  return { db, dispose: () => db.core.close() };
};

export const databases = [
  { driver: 'sqlite', create: createSqlite, skip: false },
  { driver: 'postgres', create: () => createPostgresTestDatabase(postgresUrl!), skip: !postgresUrl }
];
