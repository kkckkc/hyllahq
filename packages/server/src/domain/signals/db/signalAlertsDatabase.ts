import type { SignalAlertCondition } from '@hyllahq/api-types/signalAlertsContract';
import type { SignalKind } from '@hyllahq/api-types/signalsContract';

export type SignalAlertRuleDb = {
  id: string;
  workspace_id: string;
  channel_code: string;
  kind: SignalKind;
  /** Null for every market and the whole channel. */
  locale: string | null;
  condition: SignalAlertCondition;
  user_ids: string[];
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
};

/** Whether a record was in the problem when its latest signal of a rule was judged. */
export type SignalAlertStateDb = {
  rule_id: string;
  entity_id: string;
  /** The market of the signal; '' for the whole channel. */
  locale: string;
  breached: boolean;
  /** For a relative change, the value before it, while the record is in the problem. */
  baseline: number | null;
  /** YYYY-MM-DD of the signal judged. */
  date: string;
};

export type SignalAlertsDatabase = {
  /** Of the channel, oldest first. */
  listAlertRules(workspaceId: string, channelCode: string): Promise<SignalAlertRuleDb[]>;
  getAlertRule(
    workspaceId: string,
    channelCode: string,
    id: string
  ): Promise<SignalAlertRuleDb | null>;
  createAlertRule(rule: SignalAlertRuleDb): Promise<void>;
  /** The channel and signal kind of a rule stay as they were created. */
  updateAlertRule(rule: SignalAlertRuleDb): Promise<void>;
  /** Its state goes with it. */
  deleteAlertRule(workspaceId: string, channelCode: string, id: string): Promise<void>;
  listAlertStates(
    ruleIds: readonly string[],
    entityIds: readonly string[]
  ): Promise<SignalAlertStateDb[]>;
  /** Saves the states, replacing those of the same rule, record and market. */
  saveAlertStates(states: readonly SignalAlertStateDb[]): Promise<void>;
};
