import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { RuleDb, RuleDefinition, RulesDatabase } from './rulesDatabase';

type RuleRow = Omit<RuleDb, 'definition'> & { definition: string };

const toRule = (row: RuleRow): RuleDb => ({
  ...row,
  definition: JSON.parse(row.definition) as RuleDefinition
});

export class PostgresRulesDatabase extends PostgresDatabaseBase implements RulesDatabase {
  async listRules(workspaceId: string) {
    const rows = await this.sql<RuleRow[]>`
      SELECT * FROM derivation_rule WHERE workspace_id = ${workspaceId} ORDER BY code COLLATE "C"
    `.catch(normalizePostgresError);
    return rows.map(toRule);
  }

  async getRule(workspaceId: string, id: string) {
    const [row] = await this.sql<RuleRow[]>`
      SELECT * FROM derivation_rule WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return row ? toRule(row) : null;
  }

  async createRule(rule: RuleDb) {
    await this.sql`
      INSERT INTO derivation_rule
        (id, workspace_id, entity_type_id, code, name, enabled, definition, created_at, updated_at)
      VALUES (${rule.id}, ${rule.workspace_id}, ${rule.entity_type_id}, ${rule.code},
        ${rule.name}, ${rule.enabled}, ${JSON.stringify(rule.definition)}, ${rule.created_at},
        ${rule.updated_at})
    `.catch(normalizePostgresError);
  }

  async updateRule(rule: RuleDb) {
    await this.sql`
      UPDATE derivation_rule SET name = ${rule.name}, enabled = ${rule.enabled},
        definition = ${JSON.stringify(rule.definition)}, updated_at = ${rule.updated_at}
      WHERE workspace_id = ${rule.workspace_id} AND id = ${rule.id}
    `.catch(normalizePostgresError);
  }

  async deleteRule(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM derivation_rule WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }
}
