import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import { parseDefinition, type RuleDb, type RulesDatabase } from './rulesDatabase';

const toRule = (row: Record<string, unknown>): RuleDb => ({
  ...(row as Pick<RuleDb, 'id' | 'workspace_id' | 'entity_type_id' | 'code' | 'name'>),
  enabled: row['enabled'] === 1,
  definition: parseDefinition(row['definition'] as string),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const HELD = 'workspace_id = ? AND entity_id = ? AND token = ? AND claim = ?';
const heldParams = (stale: StaleEntity) => [
  stale.workspace_id,
  stale.entity_id,
  stale.token,
  stale.claim
];

export class SqliteRulesDatabase extends SqliteDatabaseBase implements RulesDatabase {
  async listRules(workspaceId: string) {
    return this.all(
      'SELECT * FROM derivation_rule WHERE workspace_id = ? ORDER BY code',
      [workspaceId],
      toRule
    );
  }

  async getRule(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM derivation_rule WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      toRule
    );
  }

  async createRule(rule: RuleDb) {
    this.run(
      `INSERT INTO derivation_rule
         (id, workspace_id, entity_type_id, code, name, enabled, definition, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        rule.id,
        rule.workspace_id,
        rule.entity_type_id,
        rule.code,
        rule.name,
        rule.enabled ? 1 : 0,
        JSON.stringify(rule.definition),
        rule.created_at.toISOString(),
        rule.updated_at.toISOString()
      ]
    );
  }

  async updateRule(rule: RuleDb) {
    this.run(
      `UPDATE derivation_rule SET name = ?, enabled = ?, definition = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        rule.name,
        rule.enabled ? 1 : 0,
        JSON.stringify(rule.definition),
        rule.updated_at.toISOString(),
        rule.workspace_id,
        rule.id
      ]
    );
  }

  async deleteRule(workspaceId: string, id: string) {
    this.run('DELETE FROM derivation_rule WHERE workspace_id = ? AND id = ?', [workspaceId, id]);
  }

  async markStale(workspaceId: string, entityIds: readonly string[], token: string, now: Date) {
    this.run(
      `INSERT INTO rule_proposal_stale (workspace_id, entity_id, token, attempts, next_attempt_at)
       SELECT e.workspace_id, e.id, ?, 0, ? FROM entity e
       WHERE e.workspace_id = ? AND e.id IN (SELECT value FROM json_each(?))
       ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
         token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at`,
      [token, now.toISOString(), workspaceId, JSON.stringify(entityIds)]
    );
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const due = this.all<Omit<StaleEntity, 'claim'>>(
      `SELECT workspace_id, entity_id, token, attempts FROM rule_proposal_stale
       WHERE next_attempt_at <= ? ORDER BY next_attempt_at, entity_id LIMIT ?`,
      [now.toISOString(), limit],
      row => row as Omit<StaleEntity, 'claim'>
    );
    for (const stale of due) {
      this.run(
        `UPDATE rule_proposal_stale SET next_attempt_at = ?, claim = ?
         WHERE workspace_id = ? AND entity_id = ?`,
        [leaseUntil.toISOString(), claim, stale.workspace_id, stale.entity_id]
      );
    }
    return due.map(stale => ({ ...stale, claim }));
  }

  async holdsStale(stale: StaleEntity) {
    return this.get(`SELECT 1 FROM rule_proposal_stale WHERE ${HELD}`, heldParams(stale)) !== null;
  }

  async clearStale(stale: StaleEntity) {
    this.run(`DELETE FROM rule_proposal_stale WHERE ${HELD}`, heldParams(stale));
  }

  async retryStale(stale: StaleEntity, at: Date) {
    this.run(`UPDATE rule_proposal_stale SET next_attempt_at = ?, attempts = ? WHERE ${HELD}`, [
      at.toISOString(),
      stale.attempts,
      ...heldParams(stale)
    ]);
  }
}
