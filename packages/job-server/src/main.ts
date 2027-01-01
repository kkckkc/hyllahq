import { setEmailAvailable } from '@hyllahq/server/domain/notifications/channels';
import { createNotificationDeliveryJob } from '@hyllahq/server/domain/notifications/deliveryJob';
import {
  createNotificationDigestJob,
  notificationDigestSchedule
} from '@hyllahq/server/domain/notifications/digestJob';
import {
  loadDbConfig,
  loadJobServerConfig,
  loadPluginConfig,
  loadStorageConfig
} from '@hyllahq/server/config';
import { configureExternalRules } from '@hyllahq/server/domain/rules/externalRules';
import { createDatabase } from '@hyllahq/server/db/factory';
import { plugins } from '@hyllahq/server/plugins/installed';
import { installPlugins } from '@hyllahq/server/plugins/serverPlugin';
import { assetPhashSchedule } from '@hyllahq/server/domain/assets/assetPhashJob';
import { assetDamSyncSchedule } from '@hyllahq/server/domain/assets/damSyncJob';
import { retiredRenditionsSchedule } from '@hyllahq/server/domain/assets/retiredRenditions';
import { assetRightsSchedule } from '@hyllahq/server/domain/assets/assetRightsJob';
import { createAssetJobs } from '@hyllahq/server/domain/assets/assetRenderJob';
import { createEmailJobs, createEmailSender } from '@hyllahq/server/domain/email/emailJobs';
import {
  createMaintenanceJobs,
  maintenanceSchedules
} from '@hyllahq/server/domain/jobs/maintenanceJobs';
import { ensureSystemSchedules } from '@hyllahq/server/domain/jobs/scheduling';
import {
  createViewWatchJob,
  viewWatchSchedule
} from '@hyllahq/server/domain/savedViews/viewWatchJob';
import { createConnectorJob } from '@hyllahq/server/domain/connectors/connectorJob';
import {
  createTranslationPollJob,
  createTranslationSendJob,
  translationPollSchedule
} from '@hyllahq/server/domain/translations/translationJobs';
import {
  createMemoryBackfillJob,
  memoryBackfillSchedule
} from '@hyllahq/server/domain/translationMemory/backfillJob';
import { createLiveDeliveryJob } from '@hyllahq/server/domain/liveDeliveries/liveDeliveryJob';
import { createRecurringJob } from '@hyllahq/server/domain/recurring/recurringJob';
import {
  createPublicationJob,
  createPublicationSweep,
  publicationSchedule
} from '@hyllahq/server/domain/releases/publicationJob';
import { createPublicationApplyJob } from '@hyllahq/server/domain/workspacePublications/applyPublicationJob';
import { createPublicationCaptureJob } from '@hyllahq/server/domain/workspacePublications/publicationCaptureJob';
import { createReleaseJob } from '@hyllahq/server/domain/releases/releaseJob';
import { createAmazonStatusJob } from '@hyllahq/server/domain/deliveries/amazon/amazonStatusJob';
import { createMerchantStatusJob } from '@hyllahq/server/domain/deliveries/merchant/merchantStatusJob';
import { createDeliveryJob } from '@hyllahq/server/domain/deliveries/deliveryJob';
import { createFastPathJob } from '@hyllahq/server/domain/deliveries/fastPathJob';
import { createGdsnResponseJob } from '@hyllahq/server/domain/deliveries/gdsnResponseJob';
import { createBulkActionJobs } from '@hyllahq/server/domain/bulkActions/bulkJobs';
import { askModel } from '@hyllahq/server/domain/ai/aiModel';
import { createGenerateContentJob } from '@hyllahq/server/domain/aiSuggestions/generateContentJob';
import { createClassifyJob } from '@hyllahq/server/domain/aiSuggestions/classifyJob';
import { createExtractJob } from '@hyllahq/server/domain/aiSuggestions/extractJob';
import { createTagJob } from '@hyllahq/server/domain/aiSuggestions/tagJob';
import { createAnomalyAiJob } from '@hyllahq/server/domain/anomalies/anomalyAiJob';
import {
  anomalyScanSchedule,
  createAnomalyScanJob
} from '@hyllahq/server/domain/anomalies/anomalyJob';
import {
  createSmartCategoryJob,
  smartCategorySchedule
} from '@hyllahq/server/domain/categories/smartCategoryJob';
import {
  createNightlyRulesJob,
  nightlyRulesSchedule
} from '@hyllahq/server/domain/rules/nightlyRulesJob';
import { createApplyRuleJob } from '@hyllahq/server/domain/rules/rulesJob';
import { createRuleProposalEvaluator } from '@hyllahq/server/domain/rules/ruleProposalEvaluator';
import { createQualityEvaluator } from '@hyllahq/server/domain/quality/qualityEvaluator';
import { createChannelIssuesExportJob } from '@hyllahq/server/domain/readiness/channelIssuesExportJob';
import { createReadinessEvaluator } from '@hyllahq/server/domain/readiness/readinessEvaluator';
import { createSpellChecker } from '@hyllahq/server/spellcheck/spellCheckerRegistry';
import { createAssetFetchJob } from '@hyllahq/server/domain/transfers/assetFetchJob';
import {
  createTaxonomyCheckJob,
  taxonomyCheckSchedule
} from '@hyllahq/server/domain/categories/taxonomy/taxonomyCheckJob';
import { createTaxonomyImportJob } from '@hyllahq/server/domain/categories/taxonomy/taxonomyImportJob';
import { createAuditExportJob } from '@hyllahq/server/domain/audit/auditExportJob';
import { createTransferJobs } from '@hyllahq/server/domain/transfers/transferJobs';
import { createAssetFileReader } from '@hyllahq/server/domain/assets/assetFileReader';
import { createWebhookDispatcher } from '@hyllahq/server/domain/webhooks/webhookDispatcher';
import { createStorage } from '@hyllahq/server/storage/storageFactory';
import { createLogger } from '@hyllahq/server/utils/logger';
import { createJobServer } from './worker';

const logger = createLogger('job-server');

const main = async () => {
  const config = loadJobServerConfig(process.env);
  installPlugins(plugins, loadPluginConfig(process.env));
  const checker = createSpellChecker(config.spellCheck);
  const db = await createDatabase(loadDbConfig(process.env));
  const storage = await createStorage(loadStorageConfig(process.env));
  const external = { config: config.externalConnectors, encryption: config.ai.encryption };
  configureExternalRules(external);
  await ensureSystemSchedules(db, [
    ...maintenanceSchedules,
    assetRightsSchedule,
    retiredRenditionsSchedule,
    assetPhashSchedule,
    assetDamSyncSchedule,
    viewWatchSchedule,
    smartCategorySchedule,
    taxonomyCheckSchedule,
    translationPollSchedule,
    memoryBackfillSchedule,
    publicationSchedule,
    anomalyScanSchedule,
    nightlyRulesSchedule,
    notificationDigestSchedule
  ]);

  setEmailAvailable(config.email !== undefined);
  const emailSender = config.email && createEmailSender(config.email);

  const server = createJobServer({
    ...config,
    db,
    definitions: [
      ...createMaintenanceJobs(db, config),
      ...createTransferJobs(db),
      createAuditExportJob(db),
      createChannelIssuesExportJob(db),
      createTaxonomyImportJob(db),
      createTaxonomyCheckJob(db),
      createAssetFetchJob(db, storage, config.assets),
      ...createBulkActionJobs(db),
      createClassifyJob(db, { config: config.ai, model: askModel, storage, external }),
      createGenerateContentJob(db, { config: config.ai, model: askModel, storage, external }),
      createExtractJob(db, { config: config.ai, model: askModel, storage, external }),
      createTagJob(db, { config: config.ai, model: askModel, storage, external }),
      ...createAssetJobs(db, storage, config.assets, external),
      createViewWatchJob(db),
      createSmartCategoryJob(db),
      createConnectorJob(db, external),
      createApplyRuleJob(db),
      createNightlyRulesJob(db),
      createAnomalyScanJob(db, { config: config.ai, model: askModel, storage, external }),
      createAnomalyAiJob(db, { config: config.ai, model: askModel, storage, external }),
      createTranslationSendJob(db, { config: config.ai, model: askModel }, external),
      createTranslationPollJob(db),
      createMemoryBackfillJob(db),
      createDeliveryJob(db, config, undefined, {
        open: createAssetFileReader(db, storage, {
          db,
          external,
          maxFileBytes: config.assets.maxFileBytes
        }),
        // Leaves time to send the data file, and to end what is being uploaded
        budgetMs: config.jobTimeoutMs * 0.8
      }),
      createFastPathJob(db, config),
      createGdsnResponseJob(db, config),
      createAmazonStatusJob(db, config),
      createMerchantStatusJob(db, config),
      createReleaseJob(db),
      createPublicationCaptureJob(db),
      createPublicationApplyJob(db, storage),
      createPublicationJob(db, config),
      createPublicationSweep(db),
      createLiveDeliveryJob(db),
      createRecurringJob(db),
      ...createEmailJobs(db, emailSender),
      createNotificationDeliveryJob(db, emailSender, external),
      createNotificationDigestJob(db, emailSender)
    ]
  });

  const webhooks = createWebhookDispatcher({ db, config: config.webhooks });
  const quality = createQualityEvaluator({
    db,
    checker,
    external,
    pollIntervalMs: config.pollIntervalMs
  });

  const readiness = createReadinessEvaluator({ db, pollIntervalMs: config.pollIntervalMs });

  const ruleProposals = createRuleProposalEvaluator({
    db,
    pollIntervalMs: config.pollIntervalMs
  });

  const shutdown = async () => {
    logger.info('Shutting down...');
    await Promise.all([
      server.stop(),
      webhooks.stop(),
      quality.stop(),
      readiness.stop(),
      ruleProposals.stop()
    ]);
    await db.core.close();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  logger.info(`Job server ${config.id} started using ${db.core.driver}`);
  void webhooks.start();
  void quality.start();
  void readiness.start();
  void ruleProposals.start();
  await server.start();
};

main().catch(error => {
  logger.error('Failed to start job server', error);
  process.exit(1);
});
