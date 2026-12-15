import type {
  Publication,
  PublicationIssue,
  PublicationTarget,
  ReleasePolicy
} from '@hyllahq/api-types/releasesContract';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type { JobRunStatus } from '../../jobs/db/jobsDatabase';

export type ReleaseRequest = {
  id: string;
  workspace_id: string;
  channel_code: string;
  locale: string;
  name: string;
  created_by: string;
  token_id: string | null;
  created_at: Date;
  job_run_id: string | null;
  selection: BulkSelection;
};

export type PlannedTarget = PublicationTarget & {
  version: string | null;
  entity_ids: string[];
  rejections: DeliveryRejection[];
};
export type PublicationData = Omit<Publication, 'revision' | 'targets' | 'published_at'> & {
  targets: PlannedTarget[];
  issues: PublicationIssue[];
  fingerprint: string | null;
  product_ids: string[];
};
export type PublicationUpdate = {
  data: PublicationData;
  due: Date | null;
  capture?: ReleaseCapture;
};

export type ReleaseCapture = {
  captured_at: Date;
  selected_products: number;
  excluded_products: number;
  records: number;
  snapshot: string;
};

export type ReleaseSummary = Pick<
  ReleaseRequest,
  'id' | 'channel_code' | 'locale' | 'name' | 'created_by' | 'created_at'
> & {
  captured_at: Date | null;
  selected_products: number | null;
  excluded_products: number | null;
  records: number | null;
  job_status: JobRunStatus | null;
  job_error: string | null;
  publication: string | null;
  publication_revision: number;
  published_at: Date | null;
};

export type ReleaseFilter = {
  locale?: string;
  ready?: boolean;
  offset: number;
  limit: number;
};

export type ReleasesDatabase = {
  updatePublication(
    workspace: string,
    id: string,
    revision: number,
    update: PublicationUpdate
  ): Promise<boolean>;
  duePublications(
    at: Date,
    limit: number
  ): Promise<{ workspace_id: string; channel_code: string; id: string }[]>;
  getPolicy(workspace: string): Promise<ReleasePolicy>;
  setPolicy(workspace: string, policy: ReleasePolicy): Promise<void>;
  previousPublished(
    workspace: string,
    channel: string,
    locale: string,
    id: string
  ): Promise<string | null>;
  markPublished(id: string, at: Date): Promise<void>;
  create(release: ReleaseRequest): Promise<void>;
  getRequest(workspace: string, id: string): Promise<ReleaseRequest | null>;
  getSummary(workspace: string, channel: string, id: string): Promise<ReleaseSummary | null>;
  list(workspace: string, channel: string, filter: ReleaseFilter): Promise<ReleaseSummary[]>;
  /** Only completes the release belonging to this job and only once. */
  complete(workspace: string, id: string, jobId: string, capture: ReleaseCapture): Promise<boolean>;
  readSnapshot(
    workspace: string,
    channel: string,
    locale: string,
    id: string
  ): Promise<string | null>;
};

export const releaseSummaryColumns = `r.id, r.channel_code, r.locale, r.name, r.created_by,
  r.created_at, r.captured_at, r.selected_products, r.excluded_products, r.records,
  r.publication, r.publication_revision, r.published_at,
  j.status AS job_status, j.error AS job_error`;
