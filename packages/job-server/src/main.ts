import { loadDbConfig, loadJobServerConfig } from '@hyllahq/server/config';
import { createDatabase } from '@hyllahq/server/db/factory';
import {
  createMaintenanceJobs,
  maintenanceSchedules
} from '@hyllahq/server/domain/jobs/maintenanceJobs';
import { ensureSystemSchedules } from '@hyllahq/server/domain/jobs/scheduling';
import { createTransferJobs } from '@hyllahq/server/domain/transfers/transferJobs';
import { createLogger } from '@hyllahq/server/utils/logger';
import { createJobServer } from './worker';

const logger = createLogger('job-server');

const main = async () => {
  const config = loadJobServerConfig(process.env);
  const db = await createDatabase(loadDbConfig(process.env));
  await ensureSystemSchedules(db, maintenanceSchedules);

  const server = createJobServer({
    ...config,
    db,
    definitions: [...createMaintenanceJobs(db, config), ...createTransferJobs(db)]
  });

  const shutdown = async () => {
    logger.info('Shutting down...');
    await server.stop();
    await db.core.close();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  logger.info(`Job server ${config.id} started using ${db.core.driver}`);
  await server.start();
};

main().catch(error => {
  logger.error('Failed to start job server', error);
  process.exit(1);
});
