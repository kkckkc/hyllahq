import {
  fromOldRuleActions,
  type OldRuleActions,
  type RuleActions
} from '@hyllahq/api-types/ruleActionConversion';
import { fromOldRule } from '@hyllahq/api-types/ruleFilterConversion';
import type {
  OldRuleCondition,
  RuleCheck,
  RuleDraft,
  RuleFilter,
  RuleOutput,
  RuleRunTime,
  RuleStatus
} from '@hyllahq/api-types/rulesContract';
import type { StaleEntity } from '../../../utils/staleEvaluator';

/** What a rule does and to which records of its entity type. Locales and channels use '*' for none. */
export type RuleDefinition = RuleActions & {
  /** Which records the rule writes to */
  record_filter: RuleFilter;
  /** Set for a rule for catalogs, whose channels are then `['*']` */
  catalogs?: string[];
  /** Whether its values are written or proposed for review */
  output: RuleOutput;
  /** Always on change for a check */
  runs: RuleRunTime;
  /** Set for a rule that checks values, which has no actions */
  check?: RuleCheck;
};

/** As it was stored before rules could propose, or before they could run at other times. */
type EarlierRuleDefinition = Omit<RuleDefinition, 'output' | 'runs'> & {
  output?: RuleOutput;
  runs?: undefined;
};

/**
 * As it was stored before rules could have several actions, and before they had a filter; those
 * from before conditions (#565) have none.
 */
export type OldRuleDefinition = OldRuleActions &
  ({ record_filter: RuleFilter } | { family_ids: string[]; conditions?: OldRuleCondition[] });

/** Reads a stored definition in any form. */
export const readRuleDefinition = (
  stored: RuleDefinition | EarlierRuleDefinition | OldRuleDefinition
): RuleDefinition => {
  if ('actions' in stored) {
    return { ...stored, output: stored.output ?? 'write', runs: stored.runs ?? 'on_change' };
  }
  return {
    record_filter: 'record_filter' in stored ? stored.record_filter : fromOldRule(stored),
    ...fromOldRuleActions(stored),
    output: 'write',
    runs: 'on_change'
  };
};

export const parseDefinition = (text: string) =>
  readRuleDefinition(JSON.parse(text) as RuleDefinition | OldRuleDefinition);

export type RuleDb = {
  id: string;
  workspace_id: string;
  entity_type_id: string;
  code: string;
  name: string;
  /** Only an active rule runs */
  status: RuleStatus;
  /** Of a draft, only what is finished in it, which may be no actions at all */
  definition: RuleDefinition;
  /** All there is of a draft; null for a rule that has been activated */
  draft: RuleDraft | null;
  created_at: Date;
  updated_at: Date;
  updated_by: string | null;
};

/** The last run of a rule over all records. */
export type RuleRunDb = {
  run_id: string;
  /** When it ended, or started while it has not */
  at: Date;
  /** The records with a problem; null until the run has ended */
  failed: number | null;
};

/** A rule as it is read, with the run, which saving the rule leaves as it is. */
export type StoredRuleDb = RuleDb & { last_run: RuleRunDb | null };

type RunColumns = {
  last_run_id: string | null;
  last_run_at: Date | string | null;
  last_run_failed: number | null;
};

/** A row as either database returns it, but for the columns the two return differently. */
export const readRuleRow = ({
  last_run_id,
  last_run_at,
  last_run_failed,
  definition,
  draft,
  created_at,
  updated_at,
  ...row
}: Omit<RuleDb, 'definition' | 'draft' | 'created_at' | 'updated_at'> &
  RunColumns & {
    definition: string;
    draft: string | null;
    created_at: Date | string;
    updated_at: Date | string;
  }): StoredRuleDb => ({
  ...row,
  definition: parseDefinition(definition),
  draft: draft === null ? null : (JSON.parse(draft) as RuleDraft),
  created_at: new Date(created_at),
  updated_at: new Date(updated_at),
  last_run:
    last_run_id === null || last_run_at === null
      ? null
      : { run_id: last_run_id, at: new Date(last_run_at), failed: last_run_failed }
});

export interface RulesDatabase {
  /** In code order */
  listRules(workspaceId: string): Promise<StoredRuleDb[]>;
  getRule(workspaceId: string, id: string): Promise<StoredRuleDb | null>;
  createRule(rule: RuleDb): Promise<void>;
  /** The code and entity type of a rule stay as they were created */
  updateRule(rule: RuleDb): Promise<void>;
  deleteRule(workspaceId: string, id: string): Promise<void>;
  /** Makes the run the last one of the rule. */
  startRun(workspaceId: string, code: string, runId: string, at: Date): Promise<void>;
  /** Notes how the run ended, unless another has started since. */
  finishRun(
    workspaceId: string,
    code: string,
    runId: string,
    failed: number,
    at: Date
  ): Promise<void>;

  /** Queues records for what rules propose for them to be worked out again. */
  markStale(
    workspaceId: string,
    entityIds: readonly string[],
    token: string,
    now: Date
  ): Promise<void>;
  /**
   * Takes up to `limit` due records under `claim`; they are not due again until the lease ends.
   */
  claimStale(now: Date, leaseUntil: Date, limit: number, claim: string): Promise<StaleEntity[]>;
  /**
   * Whether the mark is still the one this claim took: not cleared, marked again or claimed by
   * another since. Locks the mark until the transaction ends. Run in a transaction.
   */
  holdsStale(stale: StaleEntity): Promise<boolean>;
  /** Removes the mark, unless it has been marked again or claimed by another since. */
  clearStale(stale: StaleEntity): Promise<void>;
  /** Makes the mark due again at `at`, unless it has been marked again or claimed by another. */
  retryStale(stale: StaleEntity, at: Date): Promise<void>;
}
