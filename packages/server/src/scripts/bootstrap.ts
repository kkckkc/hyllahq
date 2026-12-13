import { parseArgs } from 'node:util';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import { loadDbConfig, loadPluginConfig } from '../config';
import { createDatabase } from '../db/factory';
import { resetDatabase } from '../db/reset';
import { seedDemoAttributes } from '../domain/attributes/demoAttributes';
import { createAdminUser } from '../domain/auth/createAdminUser';
import { seedDemoCategories } from '../domain/categories/demoCategories';
import { seedDemoRelations } from '../domain/relations/demoRelations';
import { seedDemoLocales } from '../domain/locales/demoLocales';
import { seedDemoEntities } from '../domain/entities/demoEntities';
import { seedDemoRequirements } from '../domain/requirements/demoRequirements';
import { seedDemoEntityTypes } from '../domain/entities/demoEntityTypes';
import { plugins } from '../plugins/installed';
import { installPlugins } from '../plugins/serverPlugin';
import { syncAllWorkspaces } from '../plugins/syncPlugins';

/** Starts over: deletes all data, then creates the admin user and the demo data. */
const main = async () => {
  const { values } = parseArgs({
    options: {
      username: { type: 'string' },
      password: { type: 'string' },
      email: { type: 'string' }
    }
  });
  const config = loadDbConfig(process.env);

  const username = values.username ?? process.env['ADMIN_USERNAME'];
  const password = values.password ?? process.env['ADMIN_PASSWORD'];
  if (!username || !password) {
    throw new Error('Provide --username and --password, or set ADMIN_USERNAME and ADMIN_PASSWORD');
  }
  if (process.env['NODE_ENV'] !== 'development') {
    throw new Error('Bootstrap deletes all data and requires NODE_ENV=development');
  }

  await resetDatabase(config);
  console.log('Database reset.');

  installPlugins(plugins, loadPluginConfig(process.env));
  const db = await createDatabase(config);
  try {
    await createAdminUser(db, argon2PasswordHasher, {
      username,
      password,
      email: values.email ?? process.env['ADMIN_EMAIL']
    });
    console.log(`Created admin user '${username}'.`);

    const seeded = await seedDemoLocales(db);
    console.log(`Added ${seeded.locales} locales and ${seeded.channels} channels.`);

    const { groups, attributes } = await seedDemoAttributes(db);
    console.log(`Added ${groups} attribute groups and ${attributes} attributes.`);

    if (await seedDemoEntityTypes(db)) console.log("Added the 'product' entity type.");

    const entities = await seedDemoEntities(db);
    console.log(`Added ${entities} entities.`);

    const requirements = await seedDemoRequirements(db);
    console.log(`Added ${requirements} required attributes per channel.`);

    const trees = await seedDemoCategories(db);
    console.log(`Added ${trees.trees} category trees with ${trees.categories} categories.`);

    const relations = await seedDemoRelations(db);
    console.log(`Added ${relations.types} relation types with ${relations.relations} relations.`);

    await syncAllWorkspaces(db, plugins);
  } finally {
    await db.core.close();
  }
};

main().catch(error => {
  console.error('Bootstrap failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
