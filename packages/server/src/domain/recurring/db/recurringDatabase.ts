import type { RecurringReason } from '@hyllahq/api-types/recurringContract';

/** What to make on a schedule. When, and whether it is paused, is kept by its job schedule. */
export type RecurringDefinitionDb = {
  id: string;
  workspace_id: string;
  publication_id: string;
  run_unchanged: boolean;
  owner_id: string;
  pause_reason: 'owner_access' | null;
  created_at: Date;
  updated_at: Date;
};

export type RecurringRunDb = {
  id: string;
  definition_id: string;
  job_run_id: string;
  outcome: 'published' | 'skipped' | 'failed';
  reason: RecurringReason | null;
  version_number: number | null;
  matched: number | null;
  sent: number | null;
  created_at: Date;
};

/** Recurring publications. No method opens a transaction. */
export type RecurringDatabase = {
  /** Oldest first. */
  listDefinitions(
    workspaceId: string,
    filter: { publicationId?: string }
  ): Promise<RecurringDefinitionDb[]>;
  getDefinition(id: string): Promise<RecurringDefinitionDb | null>;
  /** Reads a definition and locks it until the calling transaction ends. */
  getDefinitionForUpdate(id: string): Promise<RecurringDefinitionDb | null>;
  /** Throws a `unique` DatabaseError when the publication already repeats. */
  createDefinition(definition: RecurringDefinitionDb): Promise<void>;
  /** Saves all but the workspace, the publication and the creation. */
  updateDefinition(definition: RecurringDefinitionDb): Promise<void>;
  deleteDefinition(id: string): Promise<void>;

  /** False when the job run has been recorded already. */
  createRun(run: RecurringRunDb): Promise<boolean>;
  getRunByJob(jobRunId: string): Promise<RecurringRunDb | null>;
  /** Newest first. */
  listRuns(
    definitionId: string,
    limit: number,
    offset: number
  ): Promise<{ items: RecurringRunDb[]; total: number }>;
  deleteRunsBefore(before: Date): Promise<number>;
};
