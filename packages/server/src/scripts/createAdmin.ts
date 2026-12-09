import { parseArgs } from 'node:util';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { loadDbConfig } from '../config';
import { createDatabase } from '../db/factory';
import { createAdminUser } from '../domain/auth/createAdminUser';

/** Creates the first admin user. Safe in production: touches nothing if a user already exists. */
const main = async () => {
  const { values } = parseArgs({
    options: {
      username: { type: 'string' },
      password: { type: 'string' },
      email: { type: 'string' }
    }
  });

  const username = values.username ?? process.env['ADMIN_USERNAME'];
  const password = values.password ?? process.env['ADMIN_PASSWORD'];
  if (!username || !password) {
    throw new Error('Provide --username and --password, or set ADMIN_USERNAME and ADMIN_PASSWORD');
  }

  const db = await createDatabase(loadDbConfig(process.env));
  try {
    const user = await createAdminUser(db, argon2PasswordHasher, {
      username,
      password,
      email: values.email ?? process.env['ADMIN_EMAIL']
    });
    console.log(
      user ? `Created admin user '${username}'.` : 'Users already exist; nothing was changed.'
    );
  } finally {
    await db.core.close();
  }
};

main().catch(error => {
  console.error('Create admin failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
