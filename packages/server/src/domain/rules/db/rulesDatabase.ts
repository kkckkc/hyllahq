import {
  fromOldRuleActions,
  type OldRuleActions,
  type RuleActions
} from '@hyllahq/api-types/ruleActionConversion';
import { fromOldRule } from '@hyllahq/api-types/ruleFilterConversion';
import type { OldRuleCondition, RuleFilter, RuleOutput } from '@hyllahq/api-types/rulesContract';
import type { StaleEntity } from '../../../utils/staleEvaluator';

/** What a rule does and to which records of its entity type. Locales and channels use '*' for none. */
export type RuleDefinition = RuleActions & {
  /** Which records the rule writes to */
  record_filter: RuleFilter;
  /** Whether its values are written or proposed for review */
  output: RuleOutput;
};

/** As it was stored before rules could propose. */
type WritingRuleDefinition = Omit<RuleDefinition, 'output'> & { output?: undefined };

/**
 * As it was stored before rules could have several actions, and before they had a filter; those
 * from before conditions (#565) have none.
 */
export type OldRuleDefinition = OldRuleActions &
  ({ record_filter: RuleFilter } | { family_ids: string[]; conditions?: OldRuleCondition[] });

/** Reads a stored definition in any form. */
export const readRuleDefinition = (
  stored: RuleDefinition | WritingRuleDefinition | OldRuleDefinition
): RuleDefinition => {
  if ('actions' in stored) return { ...stored, output: stored.output ?? 'write' };
  return {
    record_filter: 'record_filter' in stored ? stored.record_filter : fromOldRule(stored),
    ...fromOldRuleActions(stored),
    output: 'write'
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
  enabled: boolean;
  definition: RuleDefinition;
  created_at: Date;
  updated_at: Date;
};

export interface RulesDatabase {
  /** In code order */
  listRules(workspaceId: string): Promise<RuleDb[]>;
  getRule(workspaceId: string, id: string): Promise<RuleDb | null>;
  createRule(rule: RuleDb): Promise<void>;
  /** The code and entity type of a rule stay as they were created */
  updateRule(rule: RuleDb): Promise<void>;
  deleteRule(workspaceId: string, id: string): Promise<void>;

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
