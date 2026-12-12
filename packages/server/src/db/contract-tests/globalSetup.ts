import { buildTemplate, dropPostgresDatabase } from './postgresTemplate';

/**
 * Migrates a template database once per run, so each test can clone it instead of migrating.
 * The name reaches the test workers through the environment.
 */
export default async function setup() {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) return;

  const template = await buildTemplate(url);
  process.env['TEST_DATABASE_TEMPLATE'] = template;
  return () => dropPostgresDatabase(url, template);
}
