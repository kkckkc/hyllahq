import type { RuleAction, RuleCondition, RuleTarget } from '@hyllahq/api-types/rulesContract';

/** What a rule does and to which records of its entity type. Locales and channels use '*' for none. */
export type RuleDefinition = {
  family_ids: string[];
  /** All must hold for the rule to write */
  conditions: RuleCondition[];
  target: RuleTarget;
  action: RuleAction;
};

/** Reads a stored definition; those from before conditions (#565) have none. */
export const parseDefinition = (text: string): RuleDefinition => ({
  conditions: [],
  ...(JSON.parse(text) as Omit<RuleDefinition, 'conditions'> & Partial<RuleDefinition>)
});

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
