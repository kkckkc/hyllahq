import { PostgresAnomaliesDatabase } from '../domain/anomalies/db/postgresAnomalies';
import { PostgresGlossaryDatabase } from '../domain/glossary/db/postgresGlossary';
import { PostgresTranslationMemoryDatabase } from '../domain/translationMemory/db/postgresTranslationMemory';
import postgres from 'postgres';
import { PostgresChangePolicyDatabase } from '../domain/changePolicy/db/postgresChangePolicy';
import { PostgresRulesDatabase } from '../domain/rules/db/postgresRules';
import { PostgresQualityDatabase } from '../domain/quality/db/postgresQuality';
import { PostgresReadinessDatabase } from '../domain/readiness/db/postgresReadiness';
import { PostgresTranslationsDatabase } from '../domain/translations/db/postgresTranslations';
import { PostgresCompletenessDatabase } from '../domain/completeness/db/postgresCompleteness';
import { PostgresPassportDatabase } from '../domain/passports/db/postgresPassport';
import { PostgresEtimDatabase } from '../domain/etim/db/postgresEtim';
import { PostgresRequirementsDatabase } from '../domain/requirements/db/postgresRequirements';
import { PostgresAttributesDatabase } from '../domain/attributes/db/postgresAttributes';
import { PostgresAuthDatabase } from '../domain/auth/db/postgresAuth';
import { PostgresChannelsDatabase } from '../domain/channels/db/postgresChannels';
import { PostgresCatalogsDatabase } from '../domain/catalogs/db/postgresCatalogs';
import { PostgresDeliveriesDatabase } from '../domain/deliveries/db/postgresDeliveries';
import { PostgresRejectionsDatabase } from '../domain/rejections/db/postgresRejections';
import { PostgresSignalAlertsDatabase } from '../domain/signals/db/postgresSignalAlerts';
import { PostgresSuppliersDatabase } from '../domain/suppliers/db/postgresSuppliers';
import { PostgresSignalsDatabase } from '../domain/signals/db/postgresSignals';
import { PostgresCategoriesDatabase } from '../domain/categories/db/postgresCategories';
import { PostgresMergesDatabase } from '../domain/merges/db/postgresMerges';
import { PostgresRelationsDatabase } from '../domain/relations/db/postgresRelations';
import { PostgresEntitiesDatabase } from '../domain/entities/db/postgresEntities';
import { PostgresExternalIdentifiersDatabase } from '../domain/externalIdentifiers/db/postgresExternalIdentifiers';
import { PostgresJobsDatabase } from '../domain/jobs/db/postgresJobs';
import { PostgresJobFilesDatabase } from '../domain/jobFiles/db/postgresJobFiles';
import { PostgresImportSourcesDatabase } from '../domain/importSources/db/postgresImportSources';
import { PostgresTasksDatabase } from '../domain/tasks/db/postgresTasks';
import { PostgresCommentsDatabase } from '../domain/comments/db/postgresComments';
import { PostgresChangeRequestsDatabase } from '../domain/changeRequests/db/postgresChangeRequests';
import { PostgresConflictsDatabase } from '../domain/conflicts/db/postgresConflicts';
import { PostgresApiTokensDatabase } from '../domain/apiTokens/db/postgresApiTokens';
import { PostgresLocalesDatabase } from '../domain/locales/db/postgresLocales';
import { PostgresHistoryDatabase } from '../domain/history/db/postgresHistory';
import { PostgresAuditDatabase } from '../domain/audit/db/postgresAudit';
import { PostgresValuesDatabase } from '../domain/values/db/postgresValues';
import { PostgresVariantsDatabase } from '../domain/variants/db/postgresVariants';
import { PostgresEventsDatabase } from '../domain/events/db/postgresEvents';
import { PostgresNotificationsDatabase } from '../domain/notifications/db/postgresNotifications';
import { PostgresAiDatabase } from '../domain/ai/db/postgresAi';
import { PostgresStoredFiltersDatabase } from '../domain/filters/db/postgresStoredFilters';
import { PostgresSavedViewsDatabase } from '../domain/savedViews/db/postgresSavedViews';
import { PostgresAssetDeliveryDatabase } from '../domain/assets/db/postgresAssetDelivery';
import { PostgresAssetLinksDatabase } from '../domain/assets/db/postgresAssetLinks';
import { PostgresAssetsDatabase } from '../domain/assets/db/postgresAssets';
import { PostgresAiUsageDatabase } from '../domain/ai/db/postgresAiUsage';
import { PostgresExternalConnectorsDatabase } from '../domain/externalConnectors/db/postgresExternalConnectors';
import { PostgresWebhooksDatabase } from '../domain/webhooks/db/postgresWebhooks';
import { PostgresWorkspacePublicationsDatabase } from '../domain/workspacePublications/db/postgresWorkspacePublications';
import { PostgresWorkspaceDatabase } from '../domain/workspace/db/postgresWorkspace';
import { PostgresListingsDatabase } from '../domain/listings/db/postgresListings';
import { PostgresLiveDeliveriesDatabase } from '../domain/liveDeliveries/db/postgresLiveDeliveries';
import { PostgresRecurringDatabase } from '../domain/recurring/db/postgresRecurring';
import { PostgresReleasesDatabase } from '../domain/releases/db/postgresReleases';
import type { DatabaseAdapter } from './database';
import { runPostgresMigrations } from './migrate';

const transactionAdapter = (sql: postgres.TransactionSql): DatabaseAdapter => ({
  auth: new PostgresAuthDatabase(sql),
  apiTokens: new PostgresApiTokensDatabase(sql),
  jobs: new PostgresJobsDatabase(sql),
  jobFiles: new PostgresJobFilesDatabase(sql),
  importSources: new PostgresImportSourcesDatabase(sql),
  workspaces: new PostgresWorkspaceDatabase(sql),
  workspacePublications: new PostgresWorkspacePublicationsDatabase(sql),
  attributes: new PostgresAttributesDatabase(sql),
  entities: new PostgresEntitiesDatabase(sql),
  values: new PostgresValuesDatabase(sql),
  conflicts: new PostgresConflictsDatabase(sql),
  locales: new PostgresLocalesDatabase(sql),
  catalogs: new PostgresCatalogsDatabase(sql),
  channels: new PostgresChannelsDatabase(sql),
  deliveries: new PostgresDeliveriesDatabase(sql),
  releases: new PostgresReleasesDatabase(sql),
  recurring: new PostgresRecurringDatabase(sql),
  liveDeliveries: new PostgresLiveDeliveriesDatabase(sql),
  listings: new PostgresListingsDatabase(sql),
  rejections: new PostgresRejectionsDatabase(sql),
  signals: new PostgresSignalsDatabase(sql),
  signalAlerts: new PostgresSignalAlertsDatabase(sql),
  suppliers: new PostgresSuppliersDatabase(sql),
  externalIdentifiers: new PostgresExternalIdentifiersDatabase(sql),
  variants: new PostgresVariantsDatabase(sql),
  categories: new PostgresCategoriesDatabase(sql),
  relations: new PostgresRelationsDatabase(sql),
  merges: new PostgresMergesDatabase(sql),
  requirements: new PostgresRequirementsDatabase(sql),
  passports: new PostgresPassportDatabase(sql),
  etim: new PostgresEtimDatabase(sql),
  rules: new PostgresRulesDatabase(sql),
  changePolicy: new PostgresChangePolicyDatabase(sql),
  anomalies: new PostgresAnomaliesDatabase(sql),
  completeness: new PostgresCompletenessDatabase(sql),
  translations: new PostgresTranslationsDatabase(sql),
  glossary: new PostgresGlossaryDatabase(sql),
  translationMemory: new PostgresTranslationMemoryDatabase(sql),
  quality: new PostgresQualityDatabase(sql),
  readiness: new PostgresReadinessDatabase(sql),
  audit: new PostgresAuditDatabase(sql),
  history: new PostgresHistoryDatabase(sql),
  events: new PostgresEventsDatabase(sql),
  webhooks: new PostgresWebhooksDatabase(sql),
  externalConnectors: new PostgresExternalConnectorsDatabase(sql),
  aiUsage: new PostgresAiUsageDatabase(sql),
  assets: new PostgresAssetsDatabase(sql),
  assetLinks: new PostgresAssetLinksDatabase(sql),
  assetDelivery: new PostgresAssetDeliveryDatabase(sql),
  notifications: new PostgresNotificationsDatabase(sql),
  savedViews: new PostgresSavedViewsDatabase(sql),
  storedFilters: new PostgresStoredFiltersDatabase(sql),
  ai: new PostgresAiDatabase(sql),
  changeRequests: new PostgresChangeRequestsDatabase(sql),
  comments: new PostgresCommentsDatabase(sql),
  tasks: new PostgresTasksDatabase(sql),
  core: {
    driver: 'postgres',
    close: async () => {
      throw new Error('Cannot close a transaction-bound database adapter');
    },
    ping: async () => {
      await sql`SELECT 1`;
    },
    transaction: async callback => callback(transactionAdapter(sql)),
    readSnapshot: async () => {
      throw new Error('Start a read snapshot on the root database adapter');
    },
    savepoint: async <T>(callback: (db: DatabaseAdapter) => Promise<T>) =>
      (await sql.savepoint(savepoint => callback(transactionAdapter(savepoint)))) as T
  }
});

export const createPostgresDatabase = async (
  url: string,
  schema?: string
): Promise<DatabaseAdapter> => {
  const sql = postgres(url, {
    max: 10,
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => {},
    connection: {
      // The statements are prepared, and after a few runs PostgreSQL would plan them without the
      // values. Which records a filter matches depends on them, and planning is cheap in comparison.
      plan_cache_mode: 'force_custom_plan',
      ...(schema ? { search_path: schema } : {})
    }
  });

  try {
    await runPostgresMigrations(sql);
  } catch (error) {
    await sql.end();
    throw error;
  }

  return {
    auth: new PostgresAuthDatabase(sql),
    apiTokens: new PostgresApiTokensDatabase(sql),
    jobs: new PostgresJobsDatabase(sql),
    jobFiles: new PostgresJobFilesDatabase(sql),
    importSources: new PostgresImportSourcesDatabase(sql),
    workspaces: new PostgresWorkspaceDatabase(sql),
    workspacePublications: new PostgresWorkspacePublicationsDatabase(sql),
    attributes: new PostgresAttributesDatabase(sql),
    entities: new PostgresEntitiesDatabase(sql),
    values: new PostgresValuesDatabase(sql),
    conflicts: new PostgresConflictsDatabase(sql),
    locales: new PostgresLocalesDatabase(sql),
    catalogs: new PostgresCatalogsDatabase(sql),
    channels: new PostgresChannelsDatabase(sql),
    deliveries: new PostgresDeliveriesDatabase(sql),
    releases: new PostgresReleasesDatabase(sql),
    recurring: new PostgresRecurringDatabase(sql),
    liveDeliveries: new PostgresLiveDeliveriesDatabase(sql),
    listings: new PostgresListingsDatabase(sql),
    rejections: new PostgresRejectionsDatabase(sql),
    signals: new PostgresSignalsDatabase(sql),
    signalAlerts: new PostgresSignalAlertsDatabase(sql),
    suppliers: new PostgresSuppliersDatabase(sql),
    externalIdentifiers: new PostgresExternalIdentifiersDatabase(sql),
    variants: new PostgresVariantsDatabase(sql),
    categories: new PostgresCategoriesDatabase(sql),
    relations: new PostgresRelationsDatabase(sql),
    merges: new PostgresMergesDatabase(sql),
    requirements: new PostgresRequirementsDatabase(sql),
    passports: new PostgresPassportDatabase(sql),
    etim: new PostgresEtimDatabase(sql),
    rules: new PostgresRulesDatabase(sql),
    changePolicy: new PostgresChangePolicyDatabase(sql),
    anomalies: new PostgresAnomaliesDatabase(sql),
    completeness: new PostgresCompletenessDatabase(sql),
    translations: new PostgresTranslationsDatabase(sql),
    glossary: new PostgresGlossaryDatabase(sql),
    translationMemory: new PostgresTranslationMemoryDatabase(sql),
    quality: new PostgresQualityDatabase(sql),
    readiness: new PostgresReadinessDatabase(sql),
    audit: new PostgresAuditDatabase(sql),
    history: new PostgresHistoryDatabase(sql),
    events: new PostgresEventsDatabase(sql),
    webhooks: new PostgresWebhooksDatabase(sql),
    externalConnectors: new PostgresExternalConnectorsDatabase(sql),
    aiUsage: new PostgresAiUsageDatabase(sql),
    assets: new PostgresAssetsDatabase(sql),
    assetLinks: new PostgresAssetLinksDatabase(sql),
    assetDelivery: new PostgresAssetDeliveryDatabase(sql),
    notifications: new PostgresNotificationsDatabase(sql),
    savedViews: new PostgresSavedViewsDatabase(sql),
    storedFilters: new PostgresStoredFiltersDatabase(sql),
    ai: new PostgresAiDatabase(sql),
    changeRequests: new PostgresChangeRequestsDatabase(sql),
    comments: new PostgresCommentsDatabase(sql),
    tasks: new PostgresTasksDatabase(sql),
    core: {
      driver: 'postgres',
      close: () => sql.end(),
      ping: async () => {
        await sql`SELECT 1`;
      },
      savepoint: async () => {
        throw new Error('Savepoints require a transaction-bound database adapter');
      },
      readSnapshot: async <T>(callback: (db: DatabaseAdapter) => Promise<T>) =>
        (
          await sql.begin('ISOLATION LEVEL REPEATABLE READ READ ONLY', async tx => ({
            value: await callback(transactionAdapter(tx))
          }))
        ).value as T,
      transaction: async <T>(callback: (db: DatabaseAdapter) => Promise<T>) =>
        (
          await sql.begin(async tx => ({
            value: await callback(transactionAdapter(tx))
          }))
        ).value as T
    }
  };
};
