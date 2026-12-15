import Database from 'better-sqlite3';
import { SqliteQualityDatabase } from '../domain/quality/db/sqliteQuality';
import { SqliteTranslationsDatabase } from '../domain/translations/db/sqliteTranslations';
import { SqliteCompletenessDatabase } from '../domain/completeness/db/sqliteCompleteness';
import { SqliteRequirementsDatabase } from '../domain/requirements/db/sqliteRequirements';
import { SqliteAttributesDatabase } from '../domain/attributes/db/sqliteAttributes';
import { SqliteAuthDatabase } from '../domain/auth/db/sqliteAuth';
import { SqliteCatalogsDatabase } from '../domain/catalogs/db/sqliteCatalogs';
import { SqliteDeliveriesDatabase } from '../domain/deliveries/db/sqliteDeliveries';
import { SqliteRejectionsDatabase } from '../domain/rejections/db/sqliteRejections';
import { SqliteCategoriesDatabase } from '../domain/categories/db/sqliteCategories';
import { SqliteMergesDatabase } from '../domain/merges/db/sqliteMerges';
import { SqliteRelationsDatabase } from '../domain/relations/db/sqliteRelations';
import { SqliteEntitiesDatabase } from '../domain/entities/db/sqliteEntities';
import { SqliteExternalIdentifiersDatabase } from '../domain/externalIdentifiers/db/sqliteExternalIdentifiers';
import { SqliteJobsDatabase } from '../domain/jobs/db/sqliteJobs';
import { SqliteJobFilesDatabase } from '../domain/jobFiles/db/sqliteJobFiles';
import { SqliteImportSourcesDatabase } from '../domain/importSources/db/sqliteImportSources';
import { SqliteChangeRequestsDatabase } from '../domain/changeRequests/db/sqliteChangeRequests';
import { SqliteConflictsDatabase } from '../domain/conflicts/db/sqliteConflicts';
import { SqliteApiTokensDatabase } from '../domain/apiTokens/db/sqliteApiTokens';
import { SqliteLocalesDatabase } from '../domain/locales/db/sqliteLocales';
import { SqliteHistoryDatabase } from '../domain/history/db/sqliteHistory';
import { SqliteAuditDatabase } from '../domain/audit/db/sqliteAudit';
import { SqliteValuesDatabase } from '../domain/values/db/sqliteValues';
import { SqliteVariantsDatabase } from '../domain/variants/db/sqliteVariants';
import { SqliteEventsDatabase } from '../domain/events/db/sqliteEvents';
import { SqliteWebhooksDatabase } from '../domain/webhooks/db/sqliteWebhooks';
import { SqliteNotificationsDatabase } from '../domain/notifications/db/sqliteNotifications';
import { SqliteAiDatabase } from '../domain/ai/db/sqliteAi';
import { SqliteSavedViewsDatabase } from '../domain/savedViews/db/sqliteSavedViews';
import { SqliteAssetDeliveryDatabase } from '../domain/assets/db/sqliteAssetDelivery';
import { SqliteAssetLinksDatabase } from '../domain/assets/db/sqliteAssetLinks';
import { SqliteAssetsDatabase } from '../domain/assets/db/sqliteAssets';
import { SqliteWorkspaceDatabase } from '../domain/workspace/db/sqliteWorkspace';
import type { DatabaseAdapter } from './database';
import { runSqliteMigrations } from './migrate';

export const createSqliteDatabase = (path: string): DatabaseAdapter => {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  runSqliteMigrations(db);

  const auth = new SqliteAuthDatabase(db);
  const apiTokens = new SqliteApiTokensDatabase(db);
  const jobs = new SqliteJobsDatabase(db);
  const jobFiles = new SqliteJobFilesDatabase(db);
  const importSources = new SqliteImportSourcesDatabase(db);
  const workspaces = new SqliteWorkspaceDatabase(db);
  const attributes = new SqliteAttributesDatabase(db);
  const entities = new SqliteEntitiesDatabase(db);
  const values = new SqliteValuesDatabase(db);
  const conflicts = new SqliteConflictsDatabase(db);
  const locales = new SqliteLocalesDatabase(db);
  const catalogs = new SqliteCatalogsDatabase(db);
  const deliveries = new SqliteDeliveriesDatabase(db);
  const rejections = new SqliteRejectionsDatabase(db);
  const externalIdentifiers = new SqliteExternalIdentifiersDatabase(db);
  const variants = new SqliteVariantsDatabase(db);
  const categories = new SqliteCategoriesDatabase(db);
  const relations = new SqliteRelationsDatabase(db);
  const merges = new SqliteMergesDatabase(db);
  const requirements = new SqliteRequirementsDatabase(db);
  const completeness = new SqliteCompletenessDatabase(db);
  const quality = new SqliteQualityDatabase(db);
  const audit = new SqliteAuditDatabase(db);
  const history = new SqliteHistoryDatabase(db);
  const events = new SqliteEventsDatabase(db);
  const webhooks = new SqliteWebhooksDatabase(db);
  const assets = new SqliteAssetsDatabase(db);
  const assetLinks = new SqliteAssetLinksDatabase(db);
  const assetDelivery = new SqliteAssetDeliveryDatabase(db);
  const notifications = new SqliteNotificationsDatabase(db);
  const savedViews = new SqliteSavedViewsDatabase(db);
  const ai = new SqliteAiDatabase(db);
  const changeRequests = new SqliteChangeRequestsDatabase(db);
  const translations = new SqliteTranslationsDatabase(db);

  // There is a single connection, so transactions are queued rather than interleaved. Statements
  // issued outside a transaction while one is open still become part of it.
  let transactionTail: Promise<void> = Promise.resolve();
  let savepointCounter = 0;

  const inTransaction: DatabaseAdapter = {
    auth,
    apiTokens,
    jobs,
    jobFiles,
    importSources,
    workspaces,
    attributes,
    entities,
    values,
    conflicts,
    locales,
    catalogs,
    deliveries,
    rejections,
    externalIdentifiers,
    variants,
    categories,
    relations,
    merges,
    requirements,
    completeness,
    quality,
    audit,
    history,
    events,
    webhooks,
    assets,
    assetLinks,
    assetDelivery,
    notifications,
    savedViews,
    ai,
    changeRequests,
    translations,
    core: {
      driver: 'sqlite',
      close: async () => {
        throw new Error('Cannot close a transaction-bound database adapter');
      },
      ping: async () => {
        db.prepare('SELECT 1').get();
      },
      transaction: async callback => callback(inTransaction),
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

  return {
    auth,
    apiTokens,
    jobs,
    jobFiles,
    importSources,
    workspaces,
    attributes,
    entities,
    values,
    conflicts,
    locales,
    catalogs,
    deliveries,
    rejections,
    externalIdentifiers,
    variants,
    categories,
    relations,
    merges,
    requirements,
    completeness,
    quality,
    audit,
    history,
    events,
    webhooks,
    assets,
    assetLinks,
    assetDelivery,
    notifications,
    savedViews,
    ai,
    changeRequests,
    translations,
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
};
