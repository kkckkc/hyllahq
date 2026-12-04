import type postgres from 'postgres';
import { DatabaseError, type NormalizedDbErrorCode } from './databaseError';

export type PostgresQueryClient = postgres.Sql | postgres.TransactionSql;

const ERROR_CODES: Record<string, NormalizedDbErrorCode> = {
  '23505': 'unique',
  '23503': 'foreign',
  '23514': 'check',
  '23502': 'notnull',
  '40P01': 'deadlock',
  '40001': 'serialization',
  '57014': 'timeout',
  '53100': 'disk_full'
};

export const normalizePostgresError = (error: unknown): never => {
  const pgCode = String((error as { code?: unknown } | null)?.code ?? '');
  const code = ERROR_CODES[pgCode] ?? (pgCode.startsWith('08') ? 'connection' : 'unknown');
  throw new DatabaseError(code, `Database operation failed (${code})`, error);
};

export class PostgresDatabaseBase {
  constructor(protected readonly sql: PostgresQueryClient) {}
}
