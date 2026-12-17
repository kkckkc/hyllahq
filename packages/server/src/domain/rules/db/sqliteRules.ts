import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { RuleDb, RuleDefinition, RulesDatabase } from './rulesDatabase';

const toRule = (row: Record<string, unknown>): RuleDb => ({
  ...(row as Pick<RuleDb, 'id' | 'workspace_id' | 'entity_type_id' | 'code' | 'name'>),
  enabled: row['enabled'] === 1,
  definition: JSON.parse(row['definition'] as string) as RuleDefinition,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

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
}
