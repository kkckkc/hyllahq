import type { TasksDatabase } from '../domain/tasks/db/tasksDatabase';
import type { CommentsDatabase } from '../domain/comments/db/commentsDatabase';
import type { AiDatabase } from '../domain/ai/db/aiDatabase';
import type { AssetDeliveryDatabase } from '../domain/assets/db/assetDeliveryDatabase';
import type { AssetLinksDatabase } from '../domain/assets/db/assetLinksDatabase';
import type { AssetsDatabase } from '../domain/assets/db/assetsDatabase';
import type { NotificationsDatabase } from '../domain/notifications/db/notificationsDatabase';
import type { SavedViewsDatabase } from '../domain/savedViews/db/savedViewsDatabase';
import type { ApiTokensDatabase } from '../domain/apiTokens/db/apiTokensDatabase';
import type { AttributesDatabase } from '../domain/attributes/db/attributesDatabase';
import type { CatalogsDatabase } from '../domain/catalogs/db/catalogsDatabase';
import type { CategoriesDatabase } from '../domain/categories/db/categoriesDatabase';
import type { CompletenessDatabase } from '../domain/completeness/db/completenessDatabase';
import type { QualityDatabase } from '../domain/quality/db/qualityDatabase';
import type { RequirementsDatabase } from '../domain/requirements/db/requirementsDatabase';
import type { RulesDatabase } from '../domain/rules/db/rulesDatabase';
import type { MergesDatabase } from '../domain/merges/db/mergesDatabase';
import type { RelationsDatabase } from '../domain/relations/db/relationsDatabase';
import type { HistoryDatabase } from '../domain/history/db/historyDatabase';
import type { AuditDatabase } from '../domain/audit/db/auditDatabase';
import type { AuthDatabase } from '../domain/auth/db/authDatabase';
import type { EntitiesDatabase } from '../domain/entities/db/entitiesDatabase';
import type { DeliveriesDatabase } from '../domain/deliveries/db/deliveriesDatabase';
import type { RejectionsDatabase } from '../domain/rejections/db/rejectionsDatabase';
import type { SignalsDatabase } from '../domain/signals/db/signalsDatabase';
import type { ExternalIdentifiersDatabase } from '../domain/externalIdentifiers/db/externalIdentifiersDatabase';
import type { LocalesDatabase } from '../domain/locales/db/localesDatabase';
import type { JobsDatabase } from '../domain/jobs/db/jobsDatabase';
import type { JobFilesDatabase } from '../domain/jobFiles/db/jobFilesDatabase';
import type { ImportSourcesDatabase } from '../domain/importSources/db/importSourcesDatabase';
import type { ChangeRequestsDatabase } from '../domain/changeRequests/db/changeRequestsDatabase';
import type { ConflictsDatabase } from '../domain/conflicts/db/conflictsDatabase';
import type { VariantsDatabase } from '../domain/variants/db/variantsDatabase';
import type { TranslationsDatabase } from '../domain/translations/db/translationsDatabase';
import type { ValuesDatabase } from '../domain/values/db/valuesDatabase';
import type { EventsDatabase } from '../domain/events/db/eventsDatabase';
import type { WebhooksDatabase } from '../domain/webhooks/db/webhooksDatabase';
import type { WorkspaceDatabase } from '../domain/workspace/db/workspaceDatabase';

import type { ListingsDatabase } from '../domain/listings/db/listingsDatabase';
import type { ReleasesDatabase } from '../domain/releases/db/releasesDatabase';

export type CoreDatabase = {
  driver: 'postgres' | 'sqlite';
  close(): Promise<void>;
  /** Resolves when the database answers a trivial query; rejects otherwise. Used for readiness. */
  ping(): Promise<void>;
  transaction<T>(callback: (db: DatabaseAdapter) => Promise<T>): Promise<T>;
  /** Reads from one consistent view for the duration of the callback. */
  readSnapshot<T>(callback: (db: DatabaseAdapter) => Promise<T>): Promise<T>;
  /** Only available on the adapter passed to a transaction callback. */
  savepoint<T>(callback: (db: DatabaseAdapter) => Promise<T>): Promise<T>;
};

/** One repository per domain area, implemented for both drivers. */
export type DatabaseAdapter = {
  core: CoreDatabase;
  auth: AuthDatabase;
  apiTokens: ApiTokensDatabase;
  jobs: JobsDatabase;
  jobFiles: JobFilesDatabase;
  importSources: ImportSourcesDatabase;
  workspaces: WorkspaceDatabase;
  attributes: AttributesDatabase;
  entities: EntitiesDatabase;
  values: ValuesDatabase;
  conflicts: ConflictsDatabase;
  locales: LocalesDatabase;
  catalogs: CatalogsDatabase;
  deliveries: DeliveriesDatabase;
  releases: ReleasesDatabase;
  listings: ListingsDatabase;
  rejections: RejectionsDatabase;
  signals: SignalsDatabase;
  externalIdentifiers: ExternalIdentifiersDatabase;
  variants: VariantsDatabase;
  categories: CategoriesDatabase;
  relations: RelationsDatabase;
  merges: MergesDatabase;
  requirements: RequirementsDatabase;
  rules: RulesDatabase;
  completeness: CompletenessDatabase;
  quality: QualityDatabase;
  audit: AuditDatabase;
  history: HistoryDatabase;
  events: EventsDatabase;
  webhooks: WebhooksDatabase;
  assets: AssetsDatabase;
  assetLinks: AssetLinksDatabase;
  assetDelivery: AssetDeliveryDatabase;
  notifications: NotificationsDatabase;
  changeRequests: ChangeRequestsDatabase;
  comments: CommentsDatabase;
  tasks: TasksDatabase;
  translations: TranslationsDatabase;
  savedViews: SavedViewsDatabase;
  ai: AiDatabase;
};
