import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { MergeDb, MergeDetailsDb, MergesDatabase } from './mergesDatabase';

export class PostgresMergesDatabase extends PostgresDatabaseBase implements MergesDatabase {
  async getMerge(workspaceId: string, mergedId: string) {
    const rows = await this.sql<MergeDetailsDb[]>`
      SELECT m.*, u.display_name AS merged_by_name FROM entity_merge m
      LEFT JOIN app_user u ON u.id = m.merged_by
      WHERE m.workspace_id = ${workspaceId} AND m.merged_id = ${mergedId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listMergedInto(workspaceId: string, intoId: string) {
    const rows = await this.sql<MergeDb[]>`
      SELECT * FROM entity_merge WHERE workspace_id = ${workspaceId} AND into_id = ${intoId}
      ORDER BY sequence, merged_id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async recordMerge(merge: MergeDb) {
    await this.sql`
      UPDATE entity_merge SET into_id = ${merge.into_id}
      WHERE workspace_id = ${merge.workspace_id} AND into_id = ${merge.merged_id}
    `.catch(normalizePostgresError);
    await this.sql`
      INSERT INTO entity_merge (workspace_id, merged_id, into_id, label, sequence, merged_by,
        merged_at)
      VALUES (${merge.workspace_id}, ${merge.merged_id}, ${merge.into_id}, ${merge.label},
        ${merge.sequence}, ${merge.merged_by}, ${merge.merged_at})
    `.catch(normalizePostgresError);
  }
}
