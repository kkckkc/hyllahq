import type { SignalAlertCondition } from '@hyllahq/api-types/signalAlertsContract';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  SignalAlertRuleDb,
  SignalAlertsDatabase,
  SignalAlertStateDb
} from './signalAlertsDatabase';

type RuleRow = Omit<SignalAlertRuleDb, 'condition' | 'user_ids'> & {
  condition: string;
  user_ids: string;
};

const toRule = (row: RuleRow): SignalAlertRuleDb => ({
  ...row,
  condition: JSON.parse(row.condition) as SignalAlertCondition,
  user_ids: JSON.parse(row.user_ids) as string[]
});

export class PostgresSignalAlertsDatabase
  extends PostgresDatabaseBase
  implements SignalAlertsDatabase
{
  async listAlertRules(workspaceId: string, channelCode: string) {
    const rows = await this.sql<RuleRow[]>`
      SELECT * FROM signal_alert_rule
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return rows.map(toRule);
  }

  async getAlertRule(workspaceId: string, channelCode: string, id: string) {
    const rows = await this.sql<RuleRow[]>`
      SELECT * FROM signal_alert_rule
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? toRule(rows[0]) : null;
  }

  async createAlertRule(rule: SignalAlertRuleDb) {
    await this.sql`
      INSERT INTO signal_alert_rule ${this.sql({
        ...rule,
        condition: JSON.stringify(rule.condition),
        user_ids: JSON.stringify(rule.user_ids)
      })}
    `.catch(normalizePostgresError);
  }

  async updateAlertRule(rule: SignalAlertRuleDb) {
    await this.sql`
      UPDATE signal_alert_rule SET locale = ${rule.locale},
        condition = ${JSON.stringify(rule.condition)}, user_ids = ${JSON.stringify(rule.user_ids)},
        enabled = ${rule.enabled}, updated_at = ${rule.updated_at}
      WHERE workspace_id = ${rule.workspace_id} AND channel_code = ${rule.channel_code}
        AND id = ${rule.id}
    `.catch(normalizePostgresError);
  }

  async deleteAlertRule(workspaceId: string, channelCode: string, id: string) {
    await this.sql`
      DELETE FROM signal_alert_rule
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async listAlertStates(ruleIds: readonly string[], entityIds: readonly string[]) {
    if (ruleIds.length === 0 || entityIds.length === 0) return [];
    return [
      ...(await this.sql<SignalAlertStateDb[]>`
        SELECT * FROM signal_alert_state
        WHERE rule_id = ANY (${[...ruleIds]}::text[]) AND entity_id = ANY (${[...entityIds]}::text[])
      `.catch(normalizePostgresError))
    ];
  }

  async saveAlertStates(states: readonly SignalAlertStateDb[]) {
    if (states.length === 0) return;
    await this.sql`
      INSERT INTO signal_alert_state ${this.sql(states.map(state => ({ ...state })))}
      ON CONFLICT (rule_id, entity_id, locale) DO UPDATE SET
        breached = excluded.breached, baseline = excluded.baseline, date = excluded.date
    `.catch(normalizePostgresError);
  }
}
