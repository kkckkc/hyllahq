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

export const dropPostgresDatabase = (adminUrl: string, name: string) =>
  withAdmin(adminUrl, sql => sql.unsafe(`DROP DATABASE IF EXISTS ${quote(name)} WITH (FORCE)`));

/**
 * Creates a database with all migrations applied, to be cloned with `CREATE DATABASE ... TEMPLATE`.
 * Leftover templates from killed runs are removed first.
 */
export const buildTemplate = async (adminUrl: string) => {
  const stale = await withAdmin(
    adminUrl,
    sql => sql<{ datname: string }[]>`
      SELECT datname FROM pg_database WHERE datname LIKE ${`${TEMPLATE_PREFIX}%`}`
  );
  for (const { datname } of stale) await dropPostgresDatabase(adminUrl, datname);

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

  const name = `${TEMPLATE_PREFIX}${randomBytes(4).toString('hex')}`;
  await createPostgresDatabase(adminUrl, name);
  // Applies the migrations; the connections must be closed before the database can be a template
  const db = await createDatabase({ driver: 'postgres', url: withDatabaseName(adminUrl, name) });
  await db.core.close();
  return name;
};
