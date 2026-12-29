import { configureExternalRules } from './domain/rules/externalRules';
import { setEmailAvailable } from './domain/notifications/channels';
import { H3, HTTPError } from 'h3';
import type { AuthProvider } from './auth/authProvider';
import type { PasswordHasher } from './auth/passwordHasher';
import type { TokenService } from './auth/tokenService';
import { isDevUserSwitcherEnabled, type ServerConfig } from './config';
import type { DatabaseAdapter } from './db/database';
import { createAiHandler } from './domain/ai/aiOrpc';
import type { AiModel } from './domain/ai/aiModel';
import { createAttributesHandler } from './domain/attributes/attributesOrpc';
import { createEntitiesHandler } from './domain/entities/entitiesOrpc';
import { createEntityTypeDraftsHandler } from './domain/entities/entityTypeDraftsOrpc';
import { createAnomaliesHandler } from './domain/anomalies/anomaliesOrpc';
import { createQualityHandler } from './domain/quality/qualityOrpc';
import { createRecordsHandler } from './domain/records/recordsOrpc';
import { createProtectedAuthHandler, createPublicHandler } from './domain/auth/authOrpc';
import { createDevHandler } from './domain/dev/devOrpc';
import { createUsersHandler } from './domain/auth/usersOrpc';
import { createInvitesHandler } from './domain/auth/invitesOrpc';
import { createOidcHandler } from './domain/auth/oidcRoutes';
import { createCatalogsHandler } from './domain/catalogs/catalogsOrpc';
import { createBulkActionsHandler } from './domain/bulkActions/bulkActionsOrpc';
import { createTransfersHandler } from './domain/transfers/transfersOrpc';
import { createExternalConnectorsHandler } from './domain/externalConnectors/externalConnectorsOrpc';
import { createExtensionsHandler } from './domain/extensions/extensionsOrpc';
import { createModelProposalsHandler } from './domain/modelProposals/modelProposalsOrpc';
import { createModelTransferHandler } from './domain/modelTransfer/modelTransferOrpc';
import { createEventsHandler } from './domain/events/eventsOrpc';
import { createWebhooksHandler } from './domain/webhooks/webhooksOrpc';
import { createArchiveHandler } from './domain/listings/archiveOrpc';
import { createWorkspacePublicationsHandler } from './domain/workspacePublications/workspacePublicationsOrpc';
import { createLiveDeliveriesHandler } from './domain/liveDeliveries/liveDeliveriesOrpc';
import { createRecurringHandler } from './domain/recurring/recurringOrpc';
import { createReleasesHandler } from './domain/releases/releasesOrpc';
import { createWorkspaceReleasesHandler } from './domain/releases/workspaceReleasesOrpc';
import { createDeliveriesHandler } from './domain/deliveries/deliveriesOrpc';
import { createImportSourcesHandler } from './domain/importSources/importSourcesOrpc';
import { createChannelsHandler } from './domain/channels/channelsOrpc';
import { createVariantsHandler } from './domain/variants/variantsOrpc';
import { createTaxonomiesHandler } from './domain/categories/taxonomiesOrpc';
import { createCategoriesHandler } from './domain/categories/categoriesOrpc';
import { createMcpRoute } from './domain/mcp/mcpHandler';
import { createLocalesHandler } from './domain/locales/localesOrpc';
import { createRelationsHandler } from './domain/relations/relationsOrpc';
import { createAuditHandler } from './domain/audit/auditOrpc';
import { createHistoryHandler } from './domain/history/historyOrpc';
import { createChangePolicyHandler } from './domain/changePolicy/changePolicyOrpc';
import { createRulesHandler } from './domain/rules/rulesOrpc';
import { createRequirementsHandler } from './domain/requirements/requirementsOrpc';
import { createExternalIdentifiersHandler } from './domain/externalIdentifiers/externalIdentifiersOrpc';
import { createJobsHandler } from './domain/jobs/jobsOrpc';
import { createCompletenessHandler } from './domain/completeness/completenessOrpc';
import { createValidationHandler } from './domain/validation/validationOrpc';
import { createChannelIssuesHandler } from './domain/readiness/channelIssuesOrpc';
import { createChannelReadinessHandler } from './domain/readiness/readinessOrpc';
import { createSignalAlertsHandler } from './domain/signals/signalAlertsOrpc';
import { createSupplierPortalHandler } from './domain/suppliers/supplierPortalOrpc';
import { createSuppliersHandler } from './domain/suppliers/suppliersOrpc';
import { createSignalsHandler } from './domain/signals/signalsOrpc';
import { createValuesHandler } from './domain/values/valuesOrpc';
import { createChangeRequestsHandler } from './domain/changeRequests/changeRequestsOrpc';
import { createGlossaryHandler } from './domain/glossary/glossaryOrpc';
import { createTranslationsHandler } from './domain/translations/translationsOrpc';
import { createConflictsHandler } from './domain/conflicts/conflictsOrpc';
import { createHomeHandler } from './domain/home/homeOrpc';
import { createMembersHandler } from './domain/workspace/membersOrpc';
import { createRolesHandler } from './domain/workspace/rolesOrpc';
import { createServiceAccountsHandler } from './domain/serviceAccounts/serviceAccountsOrpc';
import { createWorkspaceHandler } from './domain/workspace/workspaceOrpc';
import { createApiTokensHandler } from './domain/apiTokens/apiTokensOrpc';
import { createAssetFilesHandler } from './domain/assets/assetFilesHandler';
import { createAssetDeliveryHandler } from './domain/assets/assetDeliveryOrpc';
import { createAssetLinksHandler } from './domain/assets/assetLinksOrpc';
import { createAssetsHandler } from './domain/assets/assetsOrpc';
import { createDamHandler } from './domain/assets/damOrpc';
import { createPublicImagesHandler } from './domain/assets/publicImagesHandler';
import { createPassportHandler } from './domain/passports/passportOrpc';
import { createPassportTemplateHandler } from './domain/passports/passportTemplateOrpc';
import { createEtimHandler } from './domain/etim/etimOrpc';
import { createPassportQrHandler } from './domain/passports/qrHandler';
import { createDigitalLinkHandler } from './domain/passports/digitalLinkHandler';
import { createPublicPassportHandler } from './domain/passports/publicPassportHandler';

import { createTasksHandler } from './domain/tasks/tasksOrpc';
import { createCommentsHandler } from './domain/comments/commentsOrpc';
import { createNotificationsHandler } from './domain/notifications/notificationsOrpc';
import { createSavedViewsHandler } from './domain/savedViews/savedViewsOrpc';
import { createAuthMiddleware } from './middleware/auth';
import { createClientIpResolver } from './utils/clientIp';
import {
  createLivenessHandler,
  createMetricsHandler,
  createReadinessHandler,
  type ReadinessState
} from './middleware/health';
import { createRequestLoggingMiddleware } from './middleware/requestLogging';
import { createMetrics, type Metrics } from './utils/metrics';
import { createWorkspaceAccessMiddleware } from './middleware/workspaceAccess';
import { createDevLatencyMiddleware } from './middleware/devLatency';
import { securityHeaders } from './middleware/securityHeaders';
import { createStaticFilesMiddleware } from './middleware/staticFiles';
import { createLogger } from './utils/logger';
import { createOpenApiHandler } from './utils/openApiSpec';
import type { FileStorage } from './storage/fileStorage';
import { createMemoryStorage } from './storage/memoryStorage';

const logger = createLogger('http');

export type AppDependencies = {
  db: DatabaseAdapter;
  config: ServerConfig;
  authProvider: AuthProvider;
  passwordHasher: PasswordHasher;
  tokenService: TokenService;
  /** Flipped by the entry point when shutting down, so that readiness fails first */
  readiness?: ReadinessState;
  metrics?: Metrics;
  /** Where uploaded files are kept; in memory when left out, as in tests */
  storage?: FileStorage;
  /** Asks a model; the configured provider when left out, as outside tests */
  aiModel?: AiModel;
};

export const createApp = (deps: AppDependencies) => {
  configureExternalRules({
    config: deps.config.externalConnectors,
    encryption: deps.config.ai.encryption
  });
  const app = new H3({
    onError: error => {
      if (!HTTPError.isError(error) || (error.status ?? 500) >= 500) {
        logger.error(error.message, error.cause ?? error);
      }
    }
  });

  // The web app is served same-origin (Vite proxies /api in development), so no CORS headers
  const metrics = deps.metrics ?? createMetrics();
  const storage = deps.storage ?? createMemoryStorage();
  app.use(createRequestLoggingMiddleware(metrics));
  app.use(securityHeaders);
  // Operational endpoints sit before the static files, which would answer them with the app shell
  app.use(createLivenessHandler());
  app.use(createReadinessHandler(deps.db, deps.readiness ?? { shuttingDown: false }));
  app.use(createMetricsHandler(metrics, deps.config.metrics));
  if (deps.config.webDistDir) app.use(createStaticFilesMiddleware(deps.config.webDistDir));
  app.use(createDevLatencyMiddleware(deps.config.dev));
  app.use(createOpenApiHandler());
  app.use(createPublicImagesHandler(deps.db, storage));
  app.use(createPublicPassportHandler(deps.db));
  app.use(createDigitalLinkHandler(deps.db));
  app.use(createPublicHandler(deps));
  app.use(createOidcHandler(deps));
  app.use(createDevHandler(deps));
  app.use(
    createAuthMiddleware(
      deps.db,
      deps.tokenService,
      createClientIpResolver(deps.config.trustedProxies),
      isDevUserSwitcherEnabled(deps.config)
    )
  );
  app.use(createProtectedAuthHandler(deps));
  app.use(createApiTokensHandler(deps));
  app.use(createUsersHandler(deps));
  app.use(createJobsHandler(deps.db));
  app.use(createSupplierPortalHandler(deps));
  app.use(createWorkspaceAccessMiddleware(deps.db));
  app.use(createMcpRoute(deps.db, storage));
  app.use(createWorkspaceHandler(deps.db));
  app.use(createMembersHandler(deps.db));
  app.use(createInvitesHandler(deps));
  app.use(createRolesHandler(deps.db));
  app.use(createServiceAccountsHandler(deps));
  app.use(createAttributesHandler(deps.db));
  app.use(createEntitiesHandler(deps.db));
  app.use(createEntityTypeDraftsHandler(deps.db));
  app.use(createRecordsHandler(deps.db));
  app.use(createValuesHandler(deps.db));
  app.use(createChangeRequestsHandler(deps.db));
  app.use(
    createTranslationsHandler(deps.db, deps.config.ai, {
      config: deps.config.externalConnectors,
      encryption: deps.config.ai.encryption
    })
  );
  app.use(createGlossaryHandler(deps.db));
  app.use(createConflictsHandler(deps.db));
  app.use(createValidationHandler(deps.db));
  app.use(createChannelReadinessHandler(deps.db));
  app.use(createChannelIssuesHandler(deps.db));
  app.use(createSignalsHandler(deps.db));
  app.use(createSignalAlertsHandler(deps.db));
  app.use(createSuppliersHandler(deps));
  app.use(createCompletenessHandler(deps.db));
  app.use(createHomeHandler(deps.db));
  app.use(createAnomaliesHandler(deps.db));
  app.use(createQualityHandler(deps.db, deps.config.spellCheck.provider));
  app.use(createExternalIdentifiersHandler(deps.db));
  app.use(createCategoriesHandler(deps.db));
  app.use(
    createTaxonomiesHandler(
      deps.db,
      deps.config.transfers.maxFileBytes,
      deps.config.ai,
      deps.aiModel
    )
  );
  app.use(createRelationsHandler(deps.db));
  app.use(createRequirementsHandler(deps.db));
  app.use(createRulesHandler(deps.db));
  app.use(createChangePolicyHandler(deps.db));
  app.use(createAuditHandler(deps.db, deps.config.auditRetentionDays));
  app.use(createHistoryHandler(deps.db));
  app.use(createVariantsHandler(deps.db));
  app.use(createChannelsHandler(deps.db, storage, deps.config.publicAppUrl));
  app.use(createPassportQrHandler(deps.db, deps.config.publicAppUrl));
  app.use(createPassportHandler(deps.db));
  app.use(createPassportTemplateHandler(deps.db, storage));
  app.use(createEtimHandler(deps.db));
  app.use(createLocalesHandler(deps.db));
  app.use(createCatalogsHandler(deps.db));
  app.use(createTransfersHandler(deps.db, deps.config.transfers.maxFileBytes));
  app.use(createBulkActionsHandler(deps.db));
  app.use(createImportSourcesHandler(deps.db));
  app.use(createEventsHandler(deps.db));
  app.use(createWebhooksHandler(deps));
  app.use(createExternalConnectorsHandler(deps));
  app.use(createDeliveriesHandler(deps));
  app.use(createReleasesHandler(deps.db));
  app.use(createWorkspaceReleasesHandler(deps.db));
  app.use(createLiveDeliveriesHandler(deps.db));
  app.use(createRecurringHandler(deps.db));
  app.use(createArchiveHandler(deps.db));
  app.use(
    createAssetFilesHandler({
      db: deps.db,
      storage,
      maxFileBytes: deps.config.assets.maxFileBytes,
      external: {
        config: deps.config.externalConnectors,
        encryption: deps.config.ai.encryption
      }
    })
  );
  app.use(createAssetsHandler(deps.db, storage));
  app.use(
    createDamHandler(deps.db, storage, deps.config.assets.maxFileBytes, {
      config: deps.config.externalConnectors,
      encryption: deps.config.ai.encryption
    })
  );
  app.use(createAssetLinksHandler(deps.db));
  app.use(createAssetDeliveryHandler(deps.db));
  setEmailAvailable(deps.config.email !== undefined);
  app.use(createNotificationsHandler(deps.db));
  app.use(createCommentsHandler(deps.db));
  app.use(createTasksHandler(deps.db));
  app.use(createSavedViewsHandler(deps.db));
  app.use(createExtensionsHandler(deps, storage));
  app.use(createAiHandler(deps, storage));
  app.use(createModelTransferHandler(deps.db, storage));
  app.use(createWorkspacePublicationsHandler(deps.db, storage));
  app.use(createModelProposalsHandler(deps, storage));

  return app;
};
