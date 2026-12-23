import type { RecurringReason } from '@hyllahq/api-types/recurringContract';
import type { ReleaseSelection } from '@hyllahq/api-types/releasesContract';

type RecurringRelease = {
  channel_code: string;
  name: string;
  locale: string;
  selection: ReleaseSelection;
  targets: string[];
  publication_id: null;
};

type RecurringPublication = {
  channel_code: null;
  name: null;
  locale: null;
  selection: null;
  targets: null;
  publication_id: string;
};

/** What to make on a schedule. When, and whether it is paused, is kept by its job schedule. */
export type RecurringSubjectDb = RecurringRelease | RecurringPublication;
export type RecurringDefinitionDb = RecurringSubjectDb & {
  id: string;
  workspace_id: string;
  run_unchanged: boolean;
  owner_id: string;
  pause_reason: 'owner_access' | null;
  created_at: Date;
  updated_at: Date;
};
export type RecurringReleaseDb = Extract<RecurringDefinitionDb, { publication_id: null }>;

export type RecurringRunDb = {
  id: string;
  definition_id: string;
  job_run_id: string;
  /** How a released one goes on is read from its release. */
  outcome: 'released' | 'published' | 'skipped' | 'failed';
  reason: RecurringReason | null;
  release_id: string | null;
  version_number: number | null;
  matched: number | null;
  sent: number | null;
  held_back: number | null;
  content_hash: string | null;
  created_at: Date;
};

/** Recurring releases and publications. No method opens a transaction. */
export type RecurringDatabase = {
  /** Oldest first. */
  listDefinitions(
    workspaceId: string,
    filter: { channel?: string; publicationId?: string }
  ): Promise<RecurringDefinitionDb[]>;
  getDefinition(id: string): Promise<RecurringDefinitionDb | null>;
  /** Reads a definition and locks it until the calling transaction ends. */
  getDefinitionForUpdate(id: string): Promise<RecurringDefinitionDb | null>;
  /** Throws a `unique` DatabaseError when the publication already repeats. */
  createDefinition(definition: RecurringDefinitionDb): Promise<void>;
  /** Saves all but the workspace, the channel, the publication and the creation. */
  updateDefinition(definition: RecurringDefinitionDb): Promise<void>;
  deleteDefinition(id: string): Promise<void>;

  /** False when the job run has been recorded already. */
  createRun(run: RecurringRunDb): Promise<boolean>;
  getRunByJob(jobRunId: string): Promise<RecurringRunDb | null>;
  getRunByRelease(releaseId: string): Promise<RecurringRunDb | null>;
  /** The newest run that made a release, optionally only one that was published. */
  latestRelease(definitionId: string, published?: boolean): Promise<RecurringRunDb | null>;
  /** Newest first. */
  listRuns(
    definitionId: string,
    limit: number,
    offset: number
  ): Promise<{ items: RecurringRunDb[]; total: number }>;
  /** Keeps the newest release of each definition, and the newest that was published. */
  deleteRunsBefore(before: Date): Promise<number>;
};
