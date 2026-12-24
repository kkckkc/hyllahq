import { parseArgs } from 'node:util';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { loadAdminConfig, loadDbConfig, loadSetupEnv } from '../config';
import { createDatabase } from '../db/factory';
import { createAdminUser } from '../domain/auth/createAdminUser';

/** Creates the first admin user. Safe in production: touches nothing if a user already exists. */
const main = async () => {
  const { values } = parseArgs({
    options: {
      username: { type: 'string' },
      password: { type: 'string' },
      email: { type: 'string' },
      'setup-file': { type: 'string' },
      'no-setup-file': { type: 'boolean' }
    }
  });

  const env = loadSetupEnv(process.env, {
    file: values['setup-file'],
    useFile: !values['no-setup-file']
  });
  const adminInput = loadAdminConfig(env, values);

  const db = await createDatabase(loadDbConfig(process.env));
  try {
    const user = await createAdminUser(db, argon2PasswordHasher, adminInput);
    console.log(
      user ? `Created admin user '${user.username}'.` : 'Users already exist; nothing was changed.'
    );
  } finally {
    await db.core.close();
  }
};

main().catch(error => {
  console.error('Create admin failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
