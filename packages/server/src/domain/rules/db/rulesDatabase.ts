import { fromOldRule } from '@hyllahq/api-types/ruleFilterConversion';
import type {
  OldRuleCondition,
  RuleAction,
  RuleFilter,
  RuleTarget
} from '@hyllahq/api-types/rulesContract';

/** What a rule does and to which records of its entity type. Locales and channels use '*' for none. */
export type RuleDefinition = {
  /** Which records the rule writes to */
  record_filter: RuleFilter;
  target: RuleTarget;
  action: RuleAction;
};

/** As it was stored before rules had a filter; those from before conditions (#565) have none. */
export type OldRuleDefinition = Omit<RuleDefinition, 'record_filter'> & {
  family_ids: string[];
  conditions?: OldRuleCondition[];
};

/** Reads a stored definition in either form. */
export const readRuleDefinition = (stored: RuleDefinition | OldRuleDefinition): RuleDefinition => {
  if ('record_filter' in stored) return stored;
  const { family_ids, conditions, ...rest } = stored;
  return { record_filter: fromOldRule({ family_ids, conditions }), ...rest };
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
}
