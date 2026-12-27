import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import { readRuleRow, type RuleDb, type RulesDatabase } from './rulesDatabase';

type RuleRow = Parameters<typeof readRuleRow>[0];

const draftText = ({ draft }: RuleDb) => (draft === null ? null : JSON.stringify(draft));

export class PostgresRulesDatabase extends PostgresDatabaseBase implements RulesDatabase {
  async listRules(workspaceId: string) {
    const rows = await this.sql<RuleRow[]>`
      SELECT * FROM derivation_rule WHERE workspace_id = ${workspaceId} ORDER BY code COLLATE "C"
    `.catch(normalizePostgresError);
    return rows.map(readRuleRow);
  }

  async getRule(workspaceId: string, id: string) {
    const [row] = await this.sql<RuleRow[]>`
      SELECT * FROM derivation_rule WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return row ? readRuleRow(row) : null;
  }

  async createRule(rule: RuleDb) {
    await this.sql`
      INSERT INTO derivation_rule
        (id, workspace_id, entity_type_id, code, name, status, definition, draft, created_at,
          updated_at, updated_by)
      VALUES (${rule.id}, ${rule.workspace_id}, ${rule.entity_type_id}, ${rule.code},
        ${rule.name}, ${rule.status}, ${JSON.stringify(rule.definition)}, ${draftText(rule)},
        ${rule.created_at}, ${rule.updated_at}, ${rule.updated_by})
    `.catch(normalizePostgresError);
  }

  async updateRule(rule: RuleDb) {
    await this.sql`
      UPDATE derivation_rule SET name = ${rule.name}, status = ${rule.status},
        definition = ${JSON.stringify(rule.definition)}, draft = ${draftText(rule)},
        updated_at = ${rule.updated_at}, updated_by = ${rule.updated_by}
      WHERE workspace_id = ${rule.workspace_id} AND id = ${rule.id}
    `.catch(normalizePostgresError);
  }

  async deleteRule(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM derivation_rule WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async startRun(workspaceId: string, code: string, runId: string, at: Date) {
    await this.sql`
      UPDATE derivation_rule SET last_run_id = ${runId}, last_run_at = ${at},
        last_run_failed = NULL
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
  }

  async finishRun(workspaceId: string, code: string, runId: string, failed: number, at: Date) {
    await this.sql`
      UPDATE derivation_rule SET last_run_at = ${at}, last_run_failed = ${failed}
      WHERE workspace_id = ${workspaceId} AND code = ${code} AND last_run_id = ${runId}
    `.catch(normalizePostgresError);
  }

  async markStale(workspaceId: string, entityIds: readonly string[], token: string, now: Date) {
    // In one order, so that two writers never wait for each other
    await this.sql`
      INSERT INTO rule_proposal_stale (workspace_id, entity_id, token, attempts, next_attempt_at)
      SELECT e.workspace_id, e.id, ${token}, 0, ${now}::timestamptz FROM entity e
      WHERE e.workspace_id = ${workspaceId} AND e.id = ANY(${[...entityIds]}::text[])
      ORDER BY e.id
      ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
        token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at
    `.catch(normalizePostgresError);
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const rows = await this.sql<StaleEntity[]>`
      UPDATE rule_proposal_stale SET next_attempt_at = ${leaseUntil}, claim = ${claim}
      WHERE (workspace_id, entity_id) IN (
        SELECT workspace_id, entity_id FROM rule_proposal_stale WHERE next_attempt_at <= ${now}
        ORDER BY next_attempt_at, entity_id LIMIT ${limit} FOR UPDATE SKIP LOCKED
      )
      RETURNING workspace_id, entity_id, token, claim, attempts
    `.catch(normalizePostgresError);
    return [...rows];
  }

  private held(stale: StaleEntity) {
    return this.sql`workspace_id = ${stale.workspace_id} AND entity_id = ${stale.entity_id}
      AND token = ${stale.token} AND claim = ${stale.claim}`;
  }

  async holdsStale(stale: StaleEntity) {
    const rows = await this.sql`
      SELECT 1 FROM rule_proposal_stale WHERE ${this.held(stale)} FOR UPDATE
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async clearStale(stale: StaleEntity) {
    await this.sql`
      DELETE FROM rule_proposal_stale WHERE ${this.held(stale)}
    `.catch(normalizePostgresError);
  }

  async retryStale(stale: StaleEntity, at: Date) {
    await this.sql`
      UPDATE rule_proposal_stale SET next_attempt_at = ${at}, attempts = ${stale.attempts}
      WHERE ${this.held(stale)}
    `.catch(normalizePostgresError);
  }
}
