import { parseArgs } from 'node:util';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { loadDbConfig } from '../config';
import { createDatabase } from '../db/factory';
import { resetDatabase } from '../db/reset';
import { createAdminUser } from '../domain/auth/createAdminUser';

const main = async () => {
  const { values } = parseArgs({
    options: {
      username: { type: 'string' },
      password: { type: 'string' },
      email: { type: 'string' },
      reset: { type: 'boolean', default: false }
    }
  });
  const config = loadDbConfig(process.env);

  if (values.reset) {
    if (process.env['NODE_ENV'] !== 'development') {
      throw new Error('--reset deletes all data and requires NODE_ENV=development');
    }
    await resetDatabase(config);
    console.log('Database reset.');
  }

  const db = await createDatabase(config);
  try {
    if ((await db.auth.countUsers()) > 0) {
      console.log('Users already exist; nothing to do.');
      return;
    }

    const username = values.username ?? process.env['ADMIN_USERNAME'];
    const password = values.password ?? process.env['ADMIN_PASSWORD'];
    if (!username || !password) {
      throw new Error(
        'Provide --username and --password, or set ADMIN_USERNAME and ADMIN_PASSWORD'
      );
    }

    await createAdminUser(db, argon2PasswordHasher, {
      username,
      password,
      email: values.email ?? process.env['ADMIN_EMAIL']
    });
    console.log(`Created admin user '${username}'.`);
  } finally {
    await db.core.close();
  }
};

main().catch(error => {
  console.error('Bootstrap failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
