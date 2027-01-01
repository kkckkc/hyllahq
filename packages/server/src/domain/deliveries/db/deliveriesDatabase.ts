import type {
  DeliveryAssets,
  DeliveryConfig,
  DeliveryFollows,
  DeliveryFormat,
  DeliveryMethod,
  DeliveryRejection,
  DeliveryValidationRule,
  DeliveryRunStatus,
  DeliverySend,
  DeliveryTemplateColumn,
  DeliveryReason,
  FastPath
} from '@hyllahq/api-types/deliveriesContract';
import type { AmazonIssue, AmazonItemStatusCode, AmazonSettings } from '@hyllahq/api-types/amazon';
import type {
  MerchantItemIssue,
  MerchantItemStatusCode,
  MerchantSettings
} from '@hyllahq/api-types/googleMerchant';
import type { GdsnCommand, GdsnMessage, GdsnSettings, GdsnStatus } from '@hyllahq/api-types/gdsn';
import type { GdsnItem } from '../gdsnItem';
import type { StoredGrant } from '../../transfers/transferSupport';

export type DeliveryTargetDb = {
  id: string;
  workspace_id: string;
  channel_code: string;
  name: string;
  method: DeliveryMethod;
  format: DeliveryFormat;
  /** `''` for no locale. */
  locale: string;
  /** Null takes both live data and releases, until someone chooses. */
  follows: DeliveryFollows | null;
  /** Everything each time, or only what changed since. */
  send: DeliverySend;
  config: DeliveryConfig;
  validation_rules: DeliveryValidationRule[];
  /** Null sends the whole shaped export. */
  output_template: DeliveryTemplateColumn[] | null;
  /** What a file without a template holds of the assets of records. */
  assets: DeliveryAssets;
  /** Where the files of assets are uploaded, below the folder of the data file. */
  assets_folder: string;
  /** The settings of a gdsn_xml target. */
  gdsn: GdsnSettings | null;
  /** The settings of an amazon_listings target. */
  amazon: AmazonSettings | null;
  /** The settings of a google_merchant target. */
  merchant: MerchantSettings | null;
  /** The fields whose changes are sent between full deliveries. */
  fast_path: FastPath | null;
  /**
   * What fields of the channel are called now, by the names they had before, which rows that were
   * stored still have. Null or left out when none was renamed.
   */
  renamed_fields?: Record<string, string> | null;
  /** Encrypted with the installation's key. */
  secret_encrypted: string | null;
  enabled: boolean;
  /** The user whose access deliveries use: the one who saved the target last. */
  owner_user_id: string;
  /** What deliveries may reach, as it was when the owner saved the target. */
  reach: StoredGrant[] | null;
  created_at: Date;
  updated_at: Date;
};

export type DeliveryRunDb = {
  id: string;
  target_id: string;
  release_id: string | null;
  /** Null once the job run has been purged. */
  job_run_id: string | null;
  trigger_kind: 'manual' | 'schedule';
  /** Takes archived records off the target, and sends nothing else. */
  delist: boolean;
  /** Sends the changed values of the fast path, and nothing else. */
  fast_path: boolean;
  /** Uploads the files of assets of what the target holds, and sends no data. */
  assets_only: boolean;
  /** The files of assets it uploaded in all of its attempts, and their size. */
  assets_uploaded: number;
  assets_bytes: number;
  /** Those the target had already, and those that could not be uploaded. */
  assets_skipped: number;
  assets_failed: number;
  /** The version history position it was built from; null when it is not known or of a release. */
  history_sequence: number | null;
  /** One that was skipped has succeeded, with the reason. */
  status: Exclude<DeliveryRunStatus, 'skipped'>;
  /** Why it was skipped, or why the criteria of its live delivery could not be used. */
  reason: DeliveryReason | null;
  /** The run of the live delivery that started it. */
  live_run_id: string | null;
  /** Of what the target was sent, to tell whether anything changed since. */
  content_hash: string | null;
  /** Whether a target that is sent only changes got everything or changes; null for others. */
  content: 'full' | 'changes' | null;
  records: number;
  /** What it took off a target that is sent only changes. */
  removed_records: number;
  rejected_records: number;
  /** Effective data-view grants when the report was produced. */
  validation_reach: StoredGrant[] | null;
  bytes: number;
  /** The file kept for a download. */
  file_id: string | null;
  /** Where the local method wrote: the file, or the folder of several. */
  written_path: string | null;
  error: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};

/** How far a target was compared with what it holds, by the fast path or for its changes. */
export type DeliveryBaselineDb = {
  target_id: string;
  /** A fingerprint of the destination and the form of what was sent. */
  layout: string;
  /** The last change set compared; null when every record is to be compared. */
  position: number | null;
  /** The products that matched the criteria then; null when there were none, so that all did. */
  matched: string[] | null;
  /** The records of files that may or may not have arrived, which are sent again. */
  unconfirmed: string[];
  /** A fingerprint of what the owner of the target could see. */
  access: string | null;
};

/** A file of an asset that a target has, by its path from the data file. */
export type DeliveredAssetFileDb = {
  target_id: string;
  path: string;
  /** A fingerprint of where it was uploaded; what is somewhere else does not count. */
  place: string;
  size: number;
  /** The run that uploaded it, which may have been purged. */
  run_id: string;
  uploaded_at: Date;
};

/** The last full delivery or release a target was sent, for a release to be planned against. */
export type TargetHoldingDb = {
  target_id: string;
  run_id: string;
  /** The locale of what it holds. */
  locale: string;
};

export type LatestDeliveryDb = {
  channel_code: string;
  target_name: string;
  run: DeliveryRunDb;
};

/** What a gdsn_xml target has sent of a record, and where it stands. */
export type GdsnItemDb = {
  target_id: string;
  entity_id: string;
  workspace_id: string;
  gtin: string;
  /** The item as it was sent, from which it is discontinued. */
  data: GdsnItem;
  /** `''` once discontinued, so that it is sent again should the record come back. */
  content_hash: string;
  message_id: string;
  transaction_id: string;
  command: GdsnCommand;
  status: GdsnStatus;
  /** Whether it was ever accepted, after which it is changed and no longer added. */
  accepted: boolean;
  /** The channel rejections its responses made, which the next response replaces. */
  rejection_ids: string[];
  sent_at: Date;
};

export type GdsnResponseDb = {
  target_id: string;
  entity_id: string;
  /** `''` for the data pool. */
  recipient_gln: string;
  status: Exclude<GdsnStatus, 'sent'>;
  messages: GdsnMessage[];
  received_at: Date;
};

/** What an amazon_listings target has listed of a record, and where it stands. */
export type AmazonItemDb = {
  target_id: string;
  entity_id: string;
  workspace_id: string;
  sku: string;
  parent_sku: string | null;
  product_type: string;
  asin: string | null;
  /** `''` when it is to be sent again whatever it holds. */
  content_hash: string;
  offer_hash: string;
  status: AmazonItemStatusCode;
  issues: AmazonIssue[];
  /** The channel rejections its issues made, which the next answer replaces. */
  rejection_ids: string[];
  /** The delivery that sent it last, apart from price and stock; null when it is not known. */
  run_id: string | null;
  sent_at: Date;
  checked_at: Date | null;
};

export type AmazonProductTypeDb = {
  target_id: string;
  product_type: string;
  /** The marketplace and seller the schema is for. */
  scope: string;
  schema: Record<string, unknown>;
  fetched_at: Date;
};

/** What a google_merchant target has sent of a record, and how Google says it stands. */
export type MerchantItemDb = {
  target_id: string;
  entity_id: string;
  workspace_id: string;
  offer_id: string;
  content_language: string;
  feed_label: string;
  /** The delivery that sent it last, which may have been purged. */
  run_id: string;
  status: MerchantItemStatusCode;
  issues: MerchantItemIssue[];
  /** The channel rejections its issues made, which the next answer replaces. */
  rejection_ids: string[];
  sent_at: Date;
  /** When Google last told of it. */
  checked_at: Date | null;
};

/** No method opens a transaction. */
export type DeliveriesDatabase = {
  /** By name. */
  listTargets(workspaceId: string, channelCode: string): Promise<DeliveryTargetDb[]>;
  /** The targets of the workspace that follow nothing yet, by channel and name. */
  listUndecidedTargets(workspaceId: string): Promise<DeliveryTargetDb[]>;
  getTarget(
    workspaceId: string,
    channelCode: string,
    id: string,
    forUpdate?: boolean
  ): Promise<DeliveryTargetDb | null>;
  /** For the job, which only knows the id. */
  getTargetById(id: string): Promise<DeliveryTargetDb | null>;
  /** Throws a `unique` DatabaseError when the channel has a target of the name. */
  createTarget(target: DeliveryTargetDb): Promise<void>;
  /** Throws a `unique` DatabaseError when another target of the channel has the name. */
  updateTarget(target: DeliveryTargetDb): Promise<boolean>;
  /** Its runs go with it. */
  deleteTarget(workspaceId: string, channelCode: string, id: string): Promise<boolean>;

  createRun(run: DeliveryRunDb): Promise<void>;
  getRun(targetId: string, id: string): Promise<DeliveryRunDb | null>;
  getRunByJobRun(jobRunId: string): Promise<DeliveryRunDb | null>;
  updateRun(run: DeliveryRunDb): Promise<void>;
  /** Replace the report in the same transaction as the outcome. */
  replaceRejections(runId: string, rejections: readonly DeliveryRejection[]): Promise<void>;
  listRejections(runId: string, limit: number, offset: number): Promise<DeliveryRejection[]>;
  /** Newest first. */
  listRuns(targetId: string, limit: number): Promise<DeliveryRunDb[]>;
  /** Of all targets of a channel, newest first. */
  listChannelRuns(
    workspaceId: string,
    channelCode: string,
    page: { offset: number; limit: number }
  ): Promise<{ total: number; runs: DeliveryRunDb[] }>;
  /** The latest delivery of live data to each target of a channel that was held back by a pause. */
  heldRuns(workspaceId: string, channelCode: string): Promise<DeliveryRunDb[]>;
  /**
   * The latest run of the target that is, or is not, of the fast path, leaving out those skipped
   * as another was underway or the channel was paused.
   */
  latestRun(targetId: string, fastPath: boolean): Promise<DeliveryRunDb | null>;
  /** The latest full delivery other than the run that tells what the target was sent. */
  comparableRun(targetId: string, runId: string): Promise<DeliveryRunDb | null>;
  /** The latest finished run of each channel that sent something, leaving out the fast path. */
  latestRunByChannel(workspaceId: string): Promise<LatestDeliveryDb[]>;
  /** Whether a delivery of the target is queued or running; with `fastPath`, one that is or is not of it. */
  hasActiveRun(targetId: string, fastPath?: boolean): Promise<boolean>;
  getBaseline(targetId: string): Promise<DeliveryBaselineDb | null>;
  saveBaseline(baseline: DeliveryBaselineDb): Promise<void>;
  /** Has the updates of the fast path wait for a full delivery, and makes one of the next changes. */
  deleteBaseline(targetId: string): Promise<void>;
  /** The files of assets uploaded to the place for the target. */
  listAssetFiles(targetId: string, place: string): Promise<DeliveredAssetFileDb[]>;
  /** Replaces what is known of the same paths. */
  saveAssetFiles(files: readonly DeliveredAssetFileDb[]): Promise<void>;
  /** Has the files of assets uploaded again. */
  deleteAssetFiles(targetId: string): Promise<void>;
  /** Whether a target of the workspace, or of the one channel, is uploaded the files of assets. */
  uploadsAssets(workspaceId: string, channelCode?: string): Promise<boolean>;
  getHolding(targetId: string): Promise<TargetHoldingDb | null>;
  saveHolding(holding: TargetHoldingDb): Promise<void>;
  listGdsnItems(targetId: string): Promise<GdsnItemDb[]>;
  /** The items of the records, at every target. */
  listGdsnItemsOfEntities(workspaceId: string, entityIds: readonly string[]): Promise<GdsnItemDb[]>;
  /** Stores the item over what the target holds of the record. */
  saveGdsnItem(item: GdsnItemDb): Promise<void>;
  listGdsnResponses(targetId: string, entityIds: readonly string[]): Promise<GdsnResponseDb[]>;
  saveGdsnResponse(response: GdsnResponseDb): Promise<void>;
  /** When a record is sent again, what was answered before no longer holds. */
  deleteGdsnResponses(targetId: string, entityIds: readonly string[]): Promise<void>;
  listAmazonItems(targetId: string): Promise<AmazonItemDb[]>;
  /** The items of the records, at every target. */
  listAmazonItemsOfEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<AmazonItemDb[]>;
  /** Stores the item over what the target holds of the record. */
  saveAmazonItem(item: AmazonItemDb): Promise<void>;
  getAmazonProductType(targetId: string, productType: string): Promise<AmazonProductTypeDb | null>;
  saveAmazonProductType(row: AmazonProductTypeDb): Promise<void>;
  listMerchantItems(targetId: string): Promise<MerchantItemDb[]>;
  /** The items of the records, at every target. */
  listMerchantItemsOfEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<MerchantItemDb[]>;
  /** Stores the item over what the target holds of the record. */
  saveMerchantItem(item: MerchantItemDb): Promise<void>;
  /** Deletes the finished runs created before the given time. */
  deleteRunsBefore(before: Date): Promise<number>;
};
