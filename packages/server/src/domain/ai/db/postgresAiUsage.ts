import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { AiUsageDatabase, AiUsageDb, AiUsageTotals } from './aiUsageDatabase';

export class PostgresAiUsageDatabase extends PostgresDatabaseBase implements AiUsageDatabase {
  async insertUsage(usage: AiUsageDb) {
    await this.sql`
      INSERT INTO ai_usage (id, workspace_id, provider, operation, model, input_tokens,
        output_tokens, cost_micros, currency, created_at)
      VALUES (${usage.id}, ${usage.workspace_id}, ${usage.provider}, ${usage.operation},
        ${usage.model}, ${usage.input_tokens}, ${usage.output_tokens}, ${usage.cost_micros},
        ${usage.currency}, ${usage.created_at})
    `.catch(normalizePostgresError);
  }

  async usageTotals(workspaceId: string, since: Date) {
    const rows = await this.sql<
      {
        provider: string;
        operation: string;
        currency: string | null;
        calls: string;
        input_tokens: string;
        output_tokens: string;
        cost_micros: string | null;
      }[]
    >`
      SELECT provider, operation, currency, COUNT(*) AS calls,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        SUM(cost_micros) AS cost_micros
      FROM ai_usage WHERE workspace_id = ${workspaceId} AND created_at >= ${since}
      GROUP BY provider, operation, currency ORDER BY provider, operation, currency NULLS FIRST
    `.catch(normalizePostgresError);
    return rows.map(
      (row): AiUsageTotals => ({
        provider: row.provider,
        operation: row.operation,
        currency: row.currency,
        calls: Number(row.calls),
        input_tokens: Number(row.input_tokens),
        output_tokens: Number(row.output_tokens),
        cost_micros: row.cost_micros === null ? null : Number(row.cost_micros)
      })
    );
  }
}
