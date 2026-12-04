import type { AuthDatabase } from '../domain/auth/db/authDatabase';
import type { JobsDatabase } from '../domain/jobs/db/jobsDatabase';

export type CoreDatabase = {
  driver: 'postgres' | 'sqlite';
  close(): Promise<void>;
  transaction<T>(callback: (db: DatabaseAdapter) => Promise<T>): Promise<T>;
  /** Only available on the adapter passed to a transaction callback. */
  savepoint<T>(callback: (db: DatabaseAdapter) => Promise<T>): Promise<T>;
};

/** One repository per domain area, implemented for both drivers. */
export type DatabaseAdapter = {
  core: CoreDatabase;
  auth: AuthDatabase;
  jobs: JobsDatabase;
};
