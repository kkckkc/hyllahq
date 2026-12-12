import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { createDatabase } from '../factory';

export const TEMPLATE_PREFIX = 'hh_tpl_';

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Returns `url` with its database name replaced by `name`. */
export const withDatabaseName = (url: string, name: string) => {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
};

const withAdmin = async <T>(adminUrl: string, callback: (sql: postgres.Sql) => Promise<T>) => {
  const sql = postgres(adminUrl, { max: 1, onnotice: () => {} });
  try {
    return await callback(sql);
  } finally {
    await sql.end();
  }
};

export const createPostgresDatabase = (adminUrl: string, name: string, template?: string) =>
  withAdmin(adminUrl, sql =>
    sql.unsafe(`CREATE DATABASE ${quote(name)}${template ? ` TEMPLATE ${quote(template)}` : ''}`)
  );

/**
 * WITH (FORCE) cannot end a session that belongs to another role, such as an autovacuum worker
 * that happens to be attached, so the drop is retried.
 */
export const dropPostgresDatabase = async (adminUrl: string, name: string) => {
  for (let attempt = 1; ; attempt++) {
    try {
      await withAdmin(adminUrl, sql =>
        sql.unsafe(`DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`)
      );
      return;
    } catch (error) {
      if (attempt >= 5) throw error;
      await new Promise(resolve => setTimeout(resolve, 200 * attempt));
    }
  }
};

/** Templates older than this belong to a killed run; younger ones may be in use by a parallel run. */
const STALE_AFTER_MS = 60 * 60 * 1000;

const isStale = (name: string) => {
  const created = Number(name.split('_')[2]);
  return Number.isFinite(created) && Date.now() - created > STALE_AFTER_MS;
};

/**
 * Creates a database with all migrations applied, to be cloned with `CREATE DATABASE ... TEMPLATE`.
 * Leftover templates from killed runs are removed first. Names are `hh_tpl_<epoch ms>_<id>`.
 */
export const buildTemplate = async (adminUrl: string) => {
  const stale = await withAdmin(
    adminUrl,
    sql => sql<{ datname: string }[]>`
      SELECT datname FROM pg_database WHERE datname LIKE ${`${TEMPLATE_PREFIX}%`}`
  );
  for (const { datname } of stale.filter(({ datname }) => isStale(datname)))
    await dropPostgresDatabase(adminUrl, datname);

  const canCreate = await withAdmin(
    adminUrl,
    sql => sql<{ ok: boolean }[]>`
      SELECT rolcreatedb OR rolsuper AS ok FROM pg_roles WHERE rolname = current_user`
  );
  if (!canCreate[0]?.ok) {
    throw new Error(
      'The PostgreSQL tests need a role with CREATEDB. Run: ALTER ROLE <user> CREATEDB;'
    );
  }

  const name = `${TEMPLATE_PREFIX}${Date.now()}_${randomBytes(4).toString('hex')}`;
  await createPostgresDatabase(adminUrl, name);
  // Applies the migrations; the connections must be closed before the database can be a template
  const db = await createDatabase({ driver: 'postgres', url: withDatabaseName(adminUrl, name) });
  await db.core.close();
  return name;
};
