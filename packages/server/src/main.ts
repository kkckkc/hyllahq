import { createServer } from 'node:http';
import { toNodeHandler } from 'h3/node';
import { createApp } from './app';
import { argon2PasswordHasher } from './auth/argon2PasswordHasher';
import { createAuthProvider } from './auth/authProviderRegistry';
import { createJwtTokenService } from './auth/jwtTokenService';
import { loadDbConfig, loadServerConfig } from './config';
import { createDatabase } from './db/factory';
import { purgeExpiredLoginData } from './domain/auth/loginProtection';
import { createLogger } from './utils/logger';

const logger = createLogger('server');

const main = async () => {
  const config = loadServerConfig(process.env);
  const db = await createDatabase(loadDbConfig(process.env));
  const app = createApp({
    db,
    config,
    authProvider: createAuthProvider(config.authMode, {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });

  if ((await db.auth.countUsers()) === 0) {
    logger.warn('No users exist yet. Run `pnpm bootstrap` to create the first admin user.');
  }

  const purge = () =>
    purgeExpiredLoginData(db, config.securityEventRetentionDays).catch(error => {
      logger.error('Failed to purge expired login data', error);
    });
  await purge();
  const purgeTimer = setInterval(purge, 3_600_000);
  purgeTimer.unref();

  const server = createServer(toNodeHandler(app));
  server.listen(config.port, () => {
    logger.info(`Server listening on http://localhost:${config.port}`);
  });

  const shutdown = () => {
    logger.info('Shutting down...');
    clearInterval(purgeTimer);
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
