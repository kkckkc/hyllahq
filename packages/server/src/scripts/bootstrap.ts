import { parseArgs } from 'node:util';
import { argon2PasswordHasher } from '../auth/argon2PasswordHasher';
import {
  loadAdminConfig,
  loadAiConfig,
  loadDbConfig,
  loadDemoAiConfig,
  loadPluginConfig,
  loadSetupEnv,
  loadStorageConfig,
  loadWebhookConfig
} from '../config';
import { createDatabase } from '../db/factory';
import { resetDatabase } from '../db/reset';
import { seedDemoAssets } from '../domain/assets/demoAssets';
import { markReadinessStale } from '../domain/readiness/markStale';
import { seedDemoAttention } from '../domain/demoAttention';
import { seedDemoAttributes } from '../domain/attributes/demoAttributes';
import { prepareDemoAiConfig } from '../domain/ai/demoAiConfig';
import { checkAdminInput, createAdminUser } from '../domain/auth/createAdminUser';
import { seedDemoDeliveryTargets } from '../domain/deliveries/demoDeliveryTargets';
import { seedDemoUsers } from '../domain/auth/demoUsers';
import { seedDemoCategories } from '../domain/categories/demoCategories';
import { seedDemoRelations } from '../domain/relations/demoRelations';
import { seedDemoLocales } from '../domain/locales/demoLocales';
import { seedDemoEntities } from '../domain/entities/demoEntities';
import { seedDemoImportSources } from '../domain/importSources/demoImportSources';
import { seedDemoReleases } from '../domain/releases/demoReleases';
import { seedDemoRules } from '../domain/rules/demoRules';
import { seedDemoRequirements } from '../domain/requirements/demoRequirements';
import { seedDemoEntityTypes } from '../domain/entities/demoEntityTypes';
import { plugins } from '../plugins/installed';
import { installPlugins } from '../plugins/serverPlugin';
import { syncAllWorkspaces } from '../plugins/syncPlugins';
import { createStorage } from '../storage/storageFactory';

/** Starts over: deletes all data, then creates the admin user and the demo data. */
const main = async () => {
  const { values } = parseArgs({
    options: {
      username: { type: 'string' },
      password: { type: 'string' },
      email: { type: 'string' },
      'setup-file': { type: 'string' },
      'no-setup-file': { type: 'boolean' },
      'no-releases': { type: 'boolean' },
      dataset: { type: 'string', default: 'demo' }
    }
  });
  const config = loadDbConfig(process.env);
  const dataset = values.dataset;
  if (dataset !== 'demo' && dataset !== 'test') {
    throw new Error('Provide --dataset demo or --dataset test');
  }

  if (process.env['NODE_ENV'] !== 'development') {
    throw new Error('Bootstrap deletes all data and requires NODE_ENV=development');
  }

  // Everything that can be wrong with the settings is found before the data is gone
  const env = loadSetupEnv(process.env, {
    file: values['setup-file'],
    useFile: !values['no-setup-file']
  });
  const adminInput = loadAdminConfig(env, values);
  checkAdminInput(adminInput);
  const demoAi = prepareDemoAiConfig(loadDemoAiConfig(env), loadAiConfig(process.env));

  const storageConfig = loadStorageConfig(process.env);
  const storage = storageConfig.driver === 'memory' ? null : await createStorage(storageConfig);
  await resetDatabase(config);
  console.log('Database reset.');

  installPlugins(plugins, loadPluginConfig(process.env));
  const db = await createDatabase(config);
  try {
    const admin = await createAdminUser(db, argon2PasswordHasher, adminInput);
    if (!admin) throw new Error('Expected to create the platform administrator after reset');
    console.log(`Created admin user '${admin.username}'.`);

    const seeded = await seedDemoLocales(db);
    console.log(`Added ${seeded.locales} locales and ${seeded.channels} channels.`);

    const { groups, attributes } = await seedDemoAttributes(db);
    console.log(`Added ${groups} attribute groups and ${attributes} attributes.`);

    if (await seedDemoEntityTypes(db))
      console.log('Added the product, brand and material entity types.');

    const entities = await seedDemoEntities(db, 'default', dataset);
    console.log(
      `Added ${entities.products} products, ${entities.variants} variants, ${entities.brands} brands and ${entities.materials} materials.`
    );

    for (const user of await seedDemoUsers(db, argon2PasswordHasher)) {
      console.log(`Created demo user '${user.username}' (${user.role}).`);
    }

    if (storage) {
      const assets = await seedDemoAssets(db, storage, admin.id);
      console.log(`Added ${assets} demo assets.`);
    } else {
      console.log('Skipped demo media with in-memory storage.');
    }

    const requirements = await seedDemoRequirements(db);
    console.log(`Added ${requirements} required attributes per channel.`);

    const trees = await seedDemoCategories(db, 'default', dataset);
    console.log(`Added ${trees.trees} category trees with ${trees.categories} categories.`);

    const relations = await seedDemoRelations(db);
    console.log(`Added ${relations.types} relation types with ${relations.relations} relations.`);

    console.log(`Added ${await seedDemoRules(db)} rules.`);

    if (dataset === 'demo') {
      console.log(`Added ${await seedDemoImportSources(db)} import source.`);
      console.log(`Added ${await seedDemoDeliveryTargets(db, admin.id)} delivery targets.`);
    }

    const attention = await seedDemoAttention(db);
    console.log(
      `Left ${attention.conflicts} conflicts, ${attention.requests} change request and ${attention.licences} expiring licence waiting for review.`
    );

    if (demoAi.config) await db.ai.saveConfig(demoAi.config);
    for (const message of demoAi.messages) console.log(message);

    await syncAllWorkspaces(db, plugins);
    // The demo categories and relations are placed without a history that would mark them
    await markReadinessStale(db, 'default');

    if (dataset === 'demo' && !values['no-releases']) {
      const env = { ai: loadAiConfig(process.env), webhooks: loadWebhookConfig(process.env) };
      const released = await seedDemoReleases(db, env, admin);
      console.log(
        `Added ${released.releases} releases and the ${released.targets} delivery targets they go to.`
      );
    }
  } finally {
    await db.core.close();
  }
};

main().catch(error => {
  console.error('Bootstrap failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
