import type {
  DeliveryConfig,
  DeliveryFormat,
  DeliveryMethod,
  DeliveryRejection,
  DeliveryValidationRule,
  DeliveryRunStatus,
  DeliveryTemplateColumn
} from '@hyllahq/api-types/deliveriesContract';
import type { JobRecurrence } from '../../jobs/jobRecurrence';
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
  config: DeliveryConfig;
  validation_rules: DeliveryValidationRule[];
  /** Null sends the whole shaped export. */
  output_template: DeliveryTemplateColumn[] | null;
  /** Encrypted with the installation's key. */
  secret_encrypted: string | null;
  enabled: boolean;
  recurrence: JobRecurrence | null;
  /** The user whose access deliveries use: the one who saved the target last. */
  owner_user_id: string;
  /** What deliveries may reach, as it was when the owner saved the target. */
  reach: StoredGrant[] | null;
  /** The `job_schedule` that delivers it, while it has a recurrence and is enabled. */
  schedule_id: string | null;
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
  status: DeliveryRunStatus;
  records: number;
  rejected_records: number;
  /** Effective data-view grants when the report was produced. */
  validation_reach: StoredGrant[] | null;
  bytes: number;
  /** The file kept for a download. */
  file_id: string | null;
  error: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};

export type LatestDeliveryDb = {
  channel_code: string;
  target_name: string;
  run: DeliveryRunDb;
};

/** No method opens a transaction. */
export type DeliveriesDatabase = {
  /** By name. */
  listTargets(workspaceId: string, channelCode: string): Promise<DeliveryTargetDb[]>;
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
  /** The latest finished run of each channel of the workspace, across its targets. */
  latestRunByChannel(workspaceId: string): Promise<LatestDeliveryDb[]>;
  /** Whether a delivery of the target is queued or running. */
  hasActiveRun(targetId: string): Promise<boolean>;
  /** Deletes the finished runs created before the given time. */
  deleteRunsBefore(before: Date): Promise<number>;
};
