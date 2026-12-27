import type {
  StructuralChange,
  StructuralDiff
} from '@hyllahq/api-types/structuralChangesContract';
import type { ValueScope } from '../../values/valueScope';
import type { ChangeRequestStatus } from '@hyllahq/api-types/changeRequestsContract';

export type ChangeRequestDb = {
  id: string;
  workspace_id: string;
  entity_id: string;
  title: string;
  status: ChangeRequestStatus;
  /** Null for what a rule proposed, and once the author's account is deleted. */
  author: string | null;
  submitted_at: Date | null;
  decided_by: string | null;
  decision_token: string | null;
  decided_at: Date | null;
  decision_comment: string | null;
  /** The bulk action or import that proposed it; its requests are reviewed together. */
  job_run_id: string | null;
  /** The rule that proposed it; its requests are reviewed together. */
  rule_code: string | null;
  created_at: Date;
  updated_at: Date;
};

export type ChangeRequestItemDb = {
  request_id: string;
  attribute_id: string;
  /** `''` when not localised */
  locale: string;
  /** `''` when not catalog specific */
  catalog: string;
  /** `''` when not channel specific */
  channel: string;
  /** The proposed value; null removes the value of the source. */
  value: unknown;
  /** The value it would replace when it was proposed; null when there was none. */
  base_value: unknown;
  /** Whose value it becomes when approved: `ui`, an import, an AI provider or a rule. */
  source: string;
  /** Where the source has it from: a place in a file, or an AI model. */
  raw_ref: string | null;
  /** For a rule, a digest of what it had read; else null. */
  inputs_hash: string | null;
};

export type ChangeRequestFilter = {
  status?: ChangeRequestStatus;
  entity_id?: string;
  author?: string;
  job_run_id?: string;
  rule_code?: string;
  /** Only requests that no run or rule proposed. */
  without_run?: boolean;
  /** Drafts of anyone else are left out. */
  viewer: string;
};

/** Proposed changes to values. No method opens a transaction. */
export type StoredStructure = {
  changes: StructuralChange[];
  diffs: StructuralDiff[];
  entities: string[];
};

export type ChangeRequestsDatabase = {
  getStructure(requestId: string): Promise<StoredStructure | null>;
  /** Which of the requests hold structural changes. */
  listStructured(requestIds: readonly string[]): Promise<string[]>;
  setStructure(requestId: string, structure: StoredStructure | null): Promise<void>;
  /** The pending requests that would change what the channel of the catalog shows. */
  countPending(
    workspace: string,
    entities: readonly string[],
    { catalog, channel }: Pick<ValueScope, 'catalog' | 'channel'>,
    locales: readonly string[]
  ): Promise<number>;
  insertRequest(request: ChangeRequestDb, items: ChangeRequestItemDb[]): Promise<void>;
  getRequest(workspaceId: string, id: string): Promise<ChangeRequestDb | null>;
  listItems(requestId: string): Promise<ChangeRequestItemDb[]>;
  /** The items of several requests, those of a request in the order of `listItems`. */
  listItemsOf(requestIds: readonly string[]): Promise<ChangeRequestItemDb[]>;
  /** Most recently changed first. */
  listRequests(workspaceId: string, filter: ChangeRequestFilter): Promise<ChangeRequestDb[]>;
  /** The drafts and pending requests of the records, whoever wrote them. */
  listOpen(workspaceId: string, entityIds: readonly string[]): Promise<ChangeRequestDb[]>;
  /** Saves the request if its status still matches what the caller read. */
  updateRequest(request: ChangeRequestDb, previousStatus: ChangeRequestStatus): Promise<boolean>;
  /** Gives every request of a record to another, for when the two are merged. */
  moveToEntity(workspaceId: string, from: string, to: string): Promise<void>;
  /** Replaces the items of a request. */
  replaceItems(requestId: string, items: ChangeRequestItemDb[]): Promise<void>;
};
