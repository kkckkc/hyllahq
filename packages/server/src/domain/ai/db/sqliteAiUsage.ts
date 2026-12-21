import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { AiUsageDatabase, AiUsageDb, AiUsageTotals } from './aiUsageDatabase';

export class SqliteAiUsageDatabase extends SqliteDatabaseBase implements AiUsageDatabase {
  async insertUsage(usage: AiUsageDb) {
    this.run(
      `INSERT INTO ai_usage (id, workspace_id, provider, operation, model, input_tokens,
         output_tokens, cost_micros, currency, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        usage.id,
        usage.workspace_id,
        usage.provider,
        usage.operation,
        usage.model,
        usage.input_tokens,
        usage.output_tokens,
        usage.cost_micros,
        usage.currency,
        usage.created_at.toISOString()
      ]
    );
  }

  async usageTotals(workspaceId: string, since: Date) {
    return this.all<AiUsageTotals>(
      `SELECT provider, operation, currency, COUNT(*) AS calls,
         COALESCE(SUM(input_tokens), 0) AS input_tokens,
         COALESCE(SUM(output_tokens), 0) AS output_tokens,
         SUM(cost_micros) AS cost_micros
       FROM ai_usage WHERE workspace_id = ? AND created_at >= ?
       GROUP BY provider, operation, currency ORDER BY provider, operation, currency NULLS FIRST`,
      [workspaceId, since.toISOString()],
      row => ({
        provider: row['provider'] as string,
        operation: row['operation'] as string,
        currency: (row['currency'] as string | null) ?? null,
        calls: Number(row['calls']),
        input_tokens: Number(row['input_tokens']),
        output_tokens: Number(row['output_tokens']),
        cost_micros: row['cost_micros'] === null ? null : Number(row['cost_micros'])
      })
    );
  }
}
