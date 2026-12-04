import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { DbConfig } from '../config';
import type { DatabaseAdapter } from './database';
import { createPostgresDatabase } from './postgresDatabase';
import { createSqliteDatabase } from './sqliteDatabase';

/** Connects and applies any pending migrations. */
export const createDatabase = async (config: DbConfig): Promise<DatabaseAdapter> => {
  if (config.driver === 'postgres') {
    return createPostgresDatabase(config.url, config.schema);
  }

  if (config.path === ':memory:') return createSqliteDatabase(config.path);

  const path = resolve(config.path);
  await mkdir(dirname(path), { recursive: true });
  return createSqliteDatabase(path);
};
