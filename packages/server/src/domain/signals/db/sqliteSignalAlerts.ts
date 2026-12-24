import type { SignalAlertCondition } from '@hyllahq/api-types/signalAlertsContract';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  SignalAlertRuleDb,
  SignalAlertsDatabase,
  SignalAlertStateDb
} from './signalAlertsDatabase';

const toRule = (row: Record<string, unknown>): SignalAlertRuleDb => ({
  ...(row as unknown as SignalAlertRuleDb),
  condition: JSON.parse(row['condition'] as string) as SignalAlertCondition,
  user_ids: JSON.parse(row['user_ids'] as string) as string[],
  enabled: row['enabled'] === 1,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const toState = (row: Record<string, unknown>): SignalAlertStateDb => ({
  ...(row as unknown as SignalAlertStateDb),
  breached: row['breached'] === 1
});

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

export class SqliteSignalAlertsDatabase extends SqliteDatabaseBase implements SignalAlertsDatabase {
  async listAlertRules(workspaceId: string, channelCode: string) {
    return this.all(
      `SELECT * FROM signal_alert_rule WHERE workspace_id = ? AND channel_code = ?
       ORDER BY created_at, id`,
      [workspaceId, channelCode],
      toRule
    );
  }

  async getAlertRule(workspaceId: string, channelCode: string, id: string) {
    return this.get(
      `SELECT * FROM signal_alert_rule WHERE workspace_id = ? AND channel_code = ? AND id = ?`,
      [workspaceId, channelCode, id],
      toRule
    );
  }

  async createAlertRule(rule: SignalAlertRuleDb) {
    this.run(
      `INSERT INTO signal_alert_rule (id, workspace_id, channel_code, kind, locale, condition,
         user_ids, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        rule.id,
        rule.workspace_id,
        rule.channel_code,
        rule.kind,
        rule.locale,
        JSON.stringify(rule.condition),
        JSON.stringify(rule.user_ids),
        rule.enabled ? 1 : 0,
        rule.created_at.toISOString(),
        rule.updated_at.toISOString()
      ]
    );
  }

  async updateAlertRule(rule: SignalAlertRuleDb) {
    this.run(
      `UPDATE signal_alert_rule
       SET locale = ?, condition = ?, user_ids = ?, enabled = ?, updated_at = ?
       WHERE workspace_id = ? AND channel_code = ? AND id = ?`,
      [
        rule.locale,
        JSON.stringify(rule.condition),
        JSON.stringify(rule.user_ids),
        rule.enabled ? 1 : 0,
        rule.updated_at.toISOString(),
        rule.workspace_id,
        rule.channel_code,
        rule.id
      ]
    );
  }

  async deleteAlertRule(workspaceId: string, channelCode: string, id: string) {
    this.run(
      'DELETE FROM signal_alert_rule WHERE workspace_id = ? AND channel_code = ? AND id = ?',
      [workspaceId, channelCode, id]
    );
  }

  async listAlertStates(ruleIds: readonly string[], entityIds: readonly string[]) {
    if (ruleIds.length === 0 || entityIds.length === 0) return [];
    const states: SignalAlertStateDb[] = [];
    // Within SQLite's limit on parameters
    for (let at = 0; at < entityIds.length; at += 500) {
      const chunk = entityIds.slice(at, at + 500);
      states.push(
        ...this.all(
          `SELECT * FROM signal_alert_state
           WHERE rule_id IN (${marks(ruleIds)}) AND entity_id IN (${marks(chunk)})`,
          [...ruleIds, ...chunk],
          toState
        )
      );
    }
    return states;
  }

  async saveAlertStates(states: readonly SignalAlertStateDb[]) {
    for (const state of states) {
      this.run(
        `INSERT INTO signal_alert_state (rule_id, entity_id, locale, breached, baseline, date)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (rule_id, entity_id, locale) DO UPDATE SET
           breached = excluded.breached, baseline = excluded.baseline, date = excluded.date`,
        [
          state.rule_id,
          state.entity_id,
          state.locale,
          state.breached ? 1 : 0,
          state.baseline,
          state.date
        ]
      );
    }
  }
}
