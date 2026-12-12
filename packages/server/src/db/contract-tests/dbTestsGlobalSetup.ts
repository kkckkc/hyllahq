import setup from './globalSetup';

/** Only builds the template when the `*.db.test.ts` files run on PostgreSQL. */
export default async function dbTestsSetup() {
  if (process.env['TEST_DB_DRIVER'] !== 'postgres') return;
  return setup();
}
