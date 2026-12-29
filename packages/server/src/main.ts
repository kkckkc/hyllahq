import { createServer } from 'node:http';
import { toNodeHandler } from 'h3/node';
import { createApp } from './app';
import { argon2PasswordHasher } from './auth/argon2PasswordHasher';
import { createAuthProvider } from './auth/authProviderRegistry';
import { createJwtTokenService } from './auth/jwtTokenService';
import { loadDbConfig, loadPluginConfig, loadServerConfig, loadStorageConfig } from './config';
import { revokeDisabledDevSwitcherSessions } from './domain/auth/refreshSessions';
import { backfillCompleteness } from './domain/completeness/completenessService';
import { convertStoredFilters } from './domain/filters/storedFilters';
import { backfillRichTextSearch } from './domain/values/valueService';
import { plugins } from './plugins/installed';
import { installPlugins } from './plugins/serverPlugin';
import { syncAllWorkspaces } from './plugins/syncPlugins';
import { createDatabase } from './db/factory';
import { createSpellChecker } from './spellcheck/spellCheckerRegistry';
import { createStorage } from './storage/storageFactory';
import { configureLogger, createLogger } from './utils/logger';

const logger = createLogger('server');

const main = async () => {
  const config = loadServerConfig(process.env);
  configureLogger(config.logging);
  installPlugins(plugins, loadPluginConfig(process.env));
  // The job server does the checking; this refuses a provider that neither process knows
  createSpellChecker(config.spellCheck);
  const readiness = { shuttingDown: false };
  const db = await createDatabase(loadDbConfig(process.env));
  await revokeDisabledDevSwitcherSessions(db, config);
  const storage = await createStorage(loadStorageConfig(process.env));
  await syncAllWorkspaces(db, plugins);
  await backfillCompleteness(db);
  await convertStoredFilters(db);
  await backfillRichTextSearch(db);
  const app = createApp({
    db,
    config,
    readiness,
    storage,
    authProvider: createAuthProvider(config.authMode, {
      db,
      passwordHasher: argon2PasswordHasher,
      oidc: config.oidc
    }),
    passwordHasher: argon2PasswordHasher,
    tokenService: createJwtTokenService(config.jwt)
  });

  if ((await db.auth.countUsers()) === 0) {
    logger.warn(
      'No users exist yet. Run `pnpm create-admin` (or `pnpm bootstrap` in development) to create the first admin user.'
    );
  }

  const server = createServer(toNodeHandler(app));
  server.listen(config.port, () => {
    logger.info(`Server listening on http://localhost:${config.port}`);
  });

  const shutdown = () => {
    logger.info('Shutting down...');
    readiness.shuttingDown = true;
    server.close(async () => {
      await db.core.close();
      process.exit(0);
    });
    server.closeAllConnections();
  };

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
};

main().catch(error => {
  logger.error('Failed to start server', error);
  process.exit(1);
});
