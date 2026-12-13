import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { MergeDb, MergeDetailsDb, MergesDatabase } from './mergesDatabase';

const mapMerge = <T extends MergeDb>(row: Record<string, unknown>) =>
  ({ ...row, merged_at: new Date(row['merged_at'] as string) }) as T;

export class SqliteMergesDatabase extends SqliteDatabaseBase implements MergesDatabase {
  async getMerge(workspaceId: string, mergedId: string) {
    return this.get(
      `SELECT m.*, u.display_name AS merged_by_name FROM entity_merge m
       LEFT JOIN app_user u ON u.id = m.merged_by
       WHERE m.workspace_id = ? AND m.merged_id = ?`,
      [workspaceId, mergedId],
      mapMerge<MergeDetailsDb>
    );
  }

  async listMergedInto(workspaceId: string, intoId: string) {
    return this.all(
      `SELECT * FROM entity_merge WHERE workspace_id = ? AND into_id = ?
       ORDER BY sequence, merged_id`,
      [workspaceId, intoId],
      mapMerge<MergeDb>
    );
  }

  async recordMerge(merge: MergeDb) {
    this.run('UPDATE entity_merge SET into_id = ? WHERE workspace_id = ? AND into_id = ?', [
      merge.into_id,
      merge.workspace_id,
      merge.merged_id
    ]);
    this.run(
      `INSERT INTO entity_merge (workspace_id, merged_id, into_id, label, sequence, merged_by,
         merged_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        merge.workspace_id,
        merge.merged_id,
        merge.into_id,
        merge.label,
        merge.sequence,
        merge.merged_by,
        merge.merged_at.toISOString()
      ]
    );
  }
}
