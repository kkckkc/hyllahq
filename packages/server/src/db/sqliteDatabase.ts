import { SqliteAnomaliesDatabase } from '../domain/anomalies/db/sqliteAnomalies';
import { SqliteGlossaryDatabase } from '../domain/glossary/db/sqliteGlossary';
import { SqliteTranslationMemoryDatabase } from '../domain/translationMemory/db/sqliteTranslationMemory';
import Database from 'better-sqlite3';
import { SqliteChangePolicyDatabase } from '../domain/changePolicy/db/sqliteChangePolicy';
import { SqliteRulesDatabase } from '../domain/rules/db/sqliteRules';
import { SqliteQualityDatabase } from '../domain/quality/db/sqliteQuality';
import { SqliteReadinessDatabase } from '../domain/readiness/db/sqliteReadiness';
import { SqliteTranslationsDatabase } from '../domain/translations/db/sqliteTranslations';
import { SqliteCompletenessDatabase } from '../domain/completeness/db/sqliteCompleteness';
import { SqlitePassportDatabase } from '../domain/passports/db/sqlitePassport';
import { SqliteEtimDatabase } from '../domain/etim/db/sqliteEtim';
import { SqliteRequirementsDatabase } from '../domain/requirements/db/sqliteRequirements';
import { SqliteAttributesDatabase } from '../domain/attributes/db/sqliteAttributes';
import { SqliteAuthDatabase } from '../domain/auth/db/sqliteAuth';
import { SqliteChannelsDatabase } from '../domain/channels/db/sqliteChannels';
import { SqliteCatalogsDatabase } from '../domain/catalogs/db/sqliteCatalogs';
import { SqliteDeliveriesDatabase } from '../domain/deliveries/db/sqliteDeliveries';
import { SqliteRejectionsDatabase } from '../domain/rejections/db/sqliteRejections';
import { SqliteSignalAlertsDatabase } from '../domain/signals/db/sqliteSignalAlerts';
import { SqliteSuppliersDatabase } from '../domain/suppliers/db/sqliteSuppliers';
import { SqliteSignalsDatabase } from '../domain/signals/db/sqliteSignals';
import { SqliteCategoriesDatabase } from '../domain/categories/db/sqliteCategories';
import { SqliteMergesDatabase } from '../domain/merges/db/sqliteMerges';
import { SqliteRelationsDatabase } from '../domain/relations/db/sqliteRelations';
import { SqliteEntitiesDatabase } from '../domain/entities/db/sqliteEntities';
import { SqliteExternalIdentifiersDatabase } from '../domain/externalIdentifiers/db/sqliteExternalIdentifiers';
import { SqliteJobsDatabase } from '../domain/jobs/db/sqliteJobs';
import { SqliteJobFilesDatabase } from '../domain/jobFiles/db/sqliteJobFiles';
import { SqliteImportSourcesDatabase } from '../domain/importSources/db/sqliteImportSources';
import { SqliteTasksDatabase } from '../domain/tasks/db/sqliteTasks';
import { SqliteCommentsDatabase } from '../domain/comments/db/sqliteComments';
import { SqliteChangeRequestsDatabase } from '../domain/changeRequests/db/sqliteChangeRequests';
import { SqliteConflictsDatabase } from '../domain/conflicts/db/sqliteConflicts';
import { SqliteApiTokensDatabase } from '../domain/apiTokens/db/sqliteApiTokens';
import { SqliteLocalesDatabase } from '../domain/locales/db/sqliteLocales';
import { SqliteHistoryDatabase } from '../domain/history/db/sqliteHistory';
import { SqliteAuditDatabase } from '../domain/audit/db/sqliteAudit';
import { SqliteValuesDatabase } from '../domain/values/db/sqliteValues';
import { SqliteVariantsDatabase } from '../domain/variants/db/sqliteVariants';
import { SqliteEventsDatabase } from '../domain/events/db/sqliteEvents';
import { SqliteAiUsageDatabase } from '../domain/ai/db/sqliteAiUsage';
import { SqliteExternalConnectorsDatabase } from '../domain/externalConnectors/db/sqliteExternalConnectors';
import { SqliteWebhooksDatabase } from '../domain/webhooks/db/sqliteWebhooks';
import { SqliteNotificationsDatabase } from '../domain/notifications/db/sqliteNotifications';
import { SqliteAiDatabase } from '../domain/ai/db/sqliteAi';
import { SqliteStoredFiltersDatabase } from '../domain/filters/db/sqliteStoredFilters';
import { SqliteSavedViewsDatabase } from '../domain/savedViews/db/sqliteSavedViews';
import { SqliteAssetDeliveryDatabase } from '../domain/assets/db/sqliteAssetDelivery';
import { SqliteAssetLinksDatabase } from '../domain/assets/db/sqliteAssetLinks';
import { SqliteAssetsDatabase } from '../domain/assets/db/sqliteAssets';
import { SqliteWorkspacePublicationsDatabase } from '../domain/workspacePublications/db/sqliteWorkspacePublications';
import { SqliteWorkspaceDatabase } from '../domain/workspace/db/sqliteWorkspace';
import { SqliteListingsDatabase } from '../domain/listings/db/sqliteListings';
import { SqliteLiveDeliveriesDatabase } from '../domain/liveDeliveries/db/sqliteLiveDeliveries';
import { SqliteRecurringDatabase } from '../domain/recurring/db/sqliteRecurring';
import { SqliteReleasesDatabase } from '../domain/releases/db/sqliteReleases';
import type { DatabaseAdapter } from './database';
import { runSqliteMigrations } from './migrate';

const sqliteRepositories = (db: Database.Database): Omit<DatabaseAdapter, 'core'> => ({
  auth: new SqliteAuthDatabase(db),
  apiTokens: new SqliteApiTokensDatabase(db),
  jobs: new SqliteJobsDatabase(db),
  jobFiles: new SqliteJobFilesDatabase(db),
  importSources: new SqliteImportSourcesDatabase(db),
  workspaces: new SqliteWorkspaceDatabase(db),
  workspacePublications: new SqliteWorkspacePublicationsDatabase(db),
  attributes: new SqliteAttributesDatabase(db),
  entities: new SqliteEntitiesDatabase(db),
  values: new SqliteValuesDatabase(db),
  conflicts: new SqliteConflictsDatabase(db),
  locales: new SqliteLocalesDatabase(db),
  catalogs: new SqliteCatalogsDatabase(db),
  channels: new SqliteChannelsDatabase(db),
  deliveries: new SqliteDeliveriesDatabase(db),
  rejections: new SqliteRejectionsDatabase(db),
  signals: new SqliteSignalsDatabase(db),
  signalAlerts: new SqliteSignalAlertsDatabase(db),
  suppliers: new SqliteSuppliersDatabase(db),
  externalIdentifiers: new SqliteExternalIdentifiersDatabase(db),
  variants: new SqliteVariantsDatabase(db),
  categories: new SqliteCategoriesDatabase(db),
  relations: new SqliteRelationsDatabase(db),
  merges: new SqliteMergesDatabase(db),
  requirements: new SqliteRequirementsDatabase(db),
  passports: new SqlitePassportDatabase(db),
  etim: new SqliteEtimDatabase(db),
  rules: new SqliteRulesDatabase(db),
  changePolicy: new SqliteChangePolicyDatabase(db),
  anomalies: new SqliteAnomaliesDatabase(db),
  completeness: new SqliteCompletenessDatabase(db),
  quality: new SqliteQualityDatabase(db),
  readiness: new SqliteReadinessDatabase(db),
  audit: new SqliteAuditDatabase(db),
  history: new SqliteHistoryDatabase(db),
  events: new SqliteEventsDatabase(db),
  webhooks: new SqliteWebhooksDatabase(db),
  externalConnectors: new SqliteExternalConnectorsDatabase(db),
  aiUsage: new SqliteAiUsageDatabase(db),
  assets: new SqliteAssetsDatabase(db),
  assetLinks: new SqliteAssetLinksDatabase(db),
  assetDelivery: new SqliteAssetDeliveryDatabase(db),
  notifications: new SqliteNotificationsDatabase(db),
  savedViews: new SqliteSavedViewsDatabase(db),
  storedFilters: new SqliteStoredFiltersDatabase(db),
  ai: new SqliteAiDatabase(db),
  changeRequests: new SqliteChangeRequestsDatabase(db),
  comments: new SqliteCommentsDatabase(db),
  tasks: new SqliteTasksDatabase(db),
  translations: new SqliteTranslationsDatabase(db),
  glossary: new SqliteGlossaryDatabase(db),
  translationMemory: new SqliteTranslationMemoryDatabase(db),
  releases: new SqliteReleasesDatabase(db),
  recurring: new SqliteRecurringDatabase(db),
  liveDeliveries: new SqliteLiveDeliveriesDatabase(db),
  listings: new SqliteListingsDatabase(db)
});

/**
 * `image` (from {@link migratedSqliteImage}) opens an in-memory database from an already migrated
 * copy, which is much faster than migrating; `path` must then be `:memory:`.
 */
export const createSqliteDatabase = (
  path: string,
  image?: Buffer
): DatabaseAdapter & { serialize: () => Buffer } => {
  const db = image ? new Database(image) : new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  if (!image) runSqliteMigrations(db);

  const repositories = sqliteRepositories(db);

  // There is a single connection, so transactions are queued rather than interleaved. Statements
  // issued outside a transaction while one is open still become part of it.
  let transactionTail: Promise<void> = Promise.resolve();
  let savepointCounter = 0;

  const inTransaction: DatabaseAdapter = {
    ...repositories,
    core: {
      driver: 'sqlite',
      close: async () => {
        throw new Error('Cannot close a transaction-bound database adapter');
      },
      ping: async () => {
        db.prepare('SELECT 1').get();
      },
      transaction: async callback => callback(inTransaction),
      readSnapshot: async () => {
        throw new Error('Start a read snapshot on the root database adapter');
      },
      savepoint: async callback => {
        const name = `savepoint_${savepointCounter++}`;
        db.exec(`SAVEPOINT ${name}`);
        try {
          return await callback(inTransaction);
        } catch (error) {
          db.exec(`ROLLBACK TO SAVEPOINT ${name}`);
          throw error;
        } finally {
          db.exec(`RELEASE SAVEPOINT ${name}`);
        }
      }
    }
  };

  const adapter: DatabaseAdapter & { serialize: () => Buffer } = {
    ...repositories,
    /** The current contents, to open copies of it with the `image` argument. */
    serialize: () => db.serialize(),
    core: {
      driver: 'sqlite',
      close: async () => {
        db.close();
      },
      ping: async () => {
        db.prepare('SELECT 1').get();
      },
      savepoint: async () => {
        throw new Error('Savepoints require a transaction-bound database adapter');
      },
      readSnapshot: async callback => {
        if (path === ':memory:') return adapter.core.transaction(callback);
        const reader = new Database(path, { readonly: true, fileMustExist: true });
        try {
          reader.exec('BEGIN');
          const snapshot: DatabaseAdapter = {
            ...sqliteRepositories(reader),
            core: {
              ...inTransaction.core,
              ping: async () => {
                reader.prepare('SELECT 1').get();
              },
              transaction: async work => work(snapshot),
              savepoint: async () => {
                throw new Error('Savepoints are unavailable in read snapshots');
              }
            }
          };
          return await callback(snapshot);
        } finally {
          reader.close();
        }
      },
      transaction: async callback => {
        const previous = transactionTail;
        const { promise, resolve: release } = Promise.withResolvers<void>();
        transactionTail = promise;
        await previous;
        try {
          db.exec('BEGIN IMMEDIATE');
          try {
            const result = await callback(inTransaction);
            db.exec('COMMIT');
            return result;
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        } finally {
          release();
        }
      }
    }
  };
  return adapter;
};

/** A serialized, fully migrated empty in-memory database, for {@link createSqliteDatabase}. */
export const migratedSqliteImage = (): Buffer => {
  const db = new Database(':memory:');
  try {
    db.pragma('foreign_keys = ON');
    runSqliteMigrations(db);
    return db.serialize();
  } finally {
    db.close();
  }
};
