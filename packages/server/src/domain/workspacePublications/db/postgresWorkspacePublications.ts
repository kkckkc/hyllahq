import type { ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import {
  type NewVersionDb,
  type PublicationItemDb,
  type PublicationVersionDb,
  type ReceivedRecordDb,
  type VersionCapture,
  versionColumns,
  versionTables,
  type WorkspacePublicationDb,
  type WorkspacePublicationsDatabase
} from './workspacePublicationsDatabase';

type PublicationRow = Omit<WorkspacePublicationDb, 'selections' | 'excluded_ids'> & {
  selections: string;
  excluded_ids: string;
};
type VersionRow = Omit<PublicationVersionDb, 'notes'> & { notes: string };
type ItemRow = Omit<PublicationItemDb, 'data'> & { data: string };

const toPublication = (row: PublicationRow): WorkspacePublicationDb => ({
  ...row,
  selections: JSON.parse(row.selections),
  excluded_ids: JSON.parse(row.excluded_ids)
});

const toVersion = (row: VersionRow): PublicationVersionDb => ({
  ...row,
  notes: JSON.parse(row.notes)
});

export class PostgresWorkspacePublicationsDatabase
  extends PostgresDatabaseBase
  implements WorkspacePublicationsDatabase
{
  async listBySource(workspaceId: string) {
    const rows = await this.sql<PublicationRow[]>`
      SELECT * FROM workspace_publication WHERE workspace_id = ${workspaceId} ORDER BY name, id
    `.catch(normalizePostgresError);
    return rows.map(toPublication);
  }

  async listByTarget(workspaceId: string) {
    const rows = await this.sql<PublicationRow[]>`
      SELECT * FROM workspace_publication WHERE target_workspace_id = ${workspaceId}
      ORDER BY name, id
    `.catch(normalizePostgresError);
    return rows.map(toPublication);
  }

  async getPublication(id: string) {
    const [row] = await this.sql<PublicationRow[]>`
      SELECT * FROM workspace_publication WHERE id = ${id}
    `.catch(normalizePostgresError);
    return row === undefined ? null : toPublication(row);
  }

  async getPublicationForUpdate(id: string) {
    const [row] = await this.sql<PublicationRow[]>`
      SELECT * FROM workspace_publication WHERE id = ${id} FOR UPDATE
    `.catch(normalizePostgresError);
    return row === undefined ? null : toPublication(row);
  }

  async createPublication(publication: WorkspacePublicationDb) {
    await this.sql`
      INSERT INTO workspace_publication (id, workspace_id, target_workspace_id, name, selections,
        excluded_ids, status, auto_apply, created_by, accepted_by, created_at, updated_at)
      VALUES (${publication.id}, ${publication.workspace_id}, ${publication.target_workspace_id},
        ${publication.name}, ${JSON.stringify(publication.selections)},
        ${JSON.stringify(publication.excluded_ids)}, ${publication.status},
        ${publication.auto_apply}, ${publication.created_by}, ${publication.accepted_by},
        ${publication.created_at}, ${publication.updated_at})
    `.catch(normalizePostgresError);
  }

  async updatePublication(publication: WorkspacePublicationDb) {
    const result = await this.sql`
      UPDATE workspace_publication SET name = ${publication.name},
        selections = ${JSON.stringify(publication.selections)},
        excluded_ids = ${JSON.stringify(publication.excluded_ids)}, status = ${publication.status},
        auto_apply = ${publication.auto_apply}, accepted_by = ${publication.accepted_by},
        updated_at = ${publication.updated_at}
      WHERE id = ${publication.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deletePublication(id: string) {
    const result = await this.sql`
      DELETE FROM workspace_publication WHERE id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async createVersion(version: NewVersionDb) {
    await this.sql`
      INSERT INTO workspace_publication_version (publication_id, number, created_by, token_id,
        created_at, capture_run_id, notes)
      VALUES (${version.publication_id}, ${version.number}, ${version.created_by},
        ${version.token_id}, ${version.created_at}, ${version.capture_run_id}, '[]')
    `.catch(normalizePostgresError);
  }

  async listVersions(publicationId: string, limit: number) {
    const rows = await this.sql<VersionRow[]>`
      SELECT ${this.sql.unsafe(versionColumns)} FROM ${this.sql.unsafe(versionTables)}
      WHERE v.publication_id = ${publicationId} ORDER BY v.number DESC LIMIT ${limit}
    `.catch(normalizePostgresError);
    return rows.map(toVersion);
  }

  async getVersion(publicationId: string, number: number) {
    const [row] = await this.sql<VersionRow[]>`
      SELECT ${this.sql.unsafe(versionColumns)} FROM ${this.sql.unsafe(versionTables)}
      WHERE v.publication_id = ${publicationId} AND v.number = ${number}
    `.catch(normalizePostgresError);
    return row === undefined ? null : toVersion(row);
  }

  async getModel(publicationId: string, number: number) {
    const [row] = await this.sql<{ model: string | null }[]>`
      SELECT model FROM workspace_publication_version
      WHERE publication_id = ${publicationId} AND number = ${number}
    `.catch(normalizePostgresError);
    return row?.model == null ? null : (JSON.parse(row.model) as ModelDocument);
  }

  private async newest(
    publicationId: string,
    column: 'applied_at' | 'captured_at' | 'apply_run_id'
  ) {
    const [row] = await this.sql<{ number: number | null }[]>`
      SELECT MAX(number) AS number FROM workspace_publication_version
      WHERE publication_id = ${publicationId} AND ${this.sql(column)} IS NOT NULL
    `.catch(normalizePostgresError);
    return row?.number ?? null;
  }

  async appliedVersion(publicationId: string) {
    return this.newest(publicationId, 'applied_at');
  }

  async capturedVersion(publicationId: string) {
    return this.newest(publicationId, 'captured_at');
  }

  async requestedVersion(publicationId: string) {
    return this.newest(publicationId, 'apply_run_id');
  }

  async insertItems(publicationId: string, number: number, items: readonly PublicationItemDb[]) {
    if (items.length === 0) return;
    const rows = items.map(item => ({
      publication_id: publicationId,
      number,
      ordinal: item.ordinal,
      source_id: item.source_id,
      role: item.role,
      hash: item.hash,
      data: JSON.stringify(item.data)
    }));
    await this.sql`
      INSERT INTO workspace_publication_item ${this.sql(rows)}
    `.catch(normalizePostgresError);
  }

  async completeCapture(publicationId: string, number: number, capture: VersionCapture) {
    const result = await this.sql`
      UPDATE workspace_publication_version SET captured_at = ${capture.captured_at},
        model = ${JSON.stringify(capture.model)}, notes = ${JSON.stringify(capture.notes)},
        selected_records = ${capture.selected_records},
        referenced_records = ${capture.referenced_records}
      WHERE publication_id = ${publicationId} AND number = ${number} AND captured_at IS NULL
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async setApplyRun(
    publicationId: string,
    number: number,
    run: { run_id: string; token_id: string | null }
  ) {
    await this.sql`
      UPDATE workspace_publication_version SET apply_run_id = ${run.run_id},
        apply_token_id = ${run.token_id}
      WHERE publication_id = ${publicationId} AND number = ${number}
    `.catch(normalizePostgresError);
  }

  async markApplied(publicationId: string, number: number, at: Date) {
    await this.sql`
      UPDATE workspace_publication_version SET applied_at = ${at}
      WHERE publication_id = ${publicationId} AND number = ${number}
    `.catch(normalizePostgresError);
  }

  async listItems(publicationId: string, number: number, afterOrdinal: number, limit: number) {
    const rows = await this.sql<ItemRow[]>`
      SELECT ordinal, source_id, role, hash, data FROM workspace_publication_item
      WHERE publication_id = ${publicationId} AND number = ${number} AND ordinal > ${afterOrdinal}
      ORDER BY ordinal LIMIT ${limit}
    `.catch(normalizePostgresError);
    return rows.map(row => ({ ...row, data: JSON.parse(row.data) as PublicationItemDb['data'] }));
  }

  async listItemIds(publicationId: string, number: number) {
    return await this.sql<Pick<PublicationItemDb, 'source_id' | 'role'>[]>`
      SELECT source_id, role FROM workspace_publication_item
      WHERE publication_id = ${publicationId} AND number = ${number} ORDER BY ordinal
    `.catch(normalizePostgresError);
  }

  async deleteItemsBefore(publicationId: string, number: number) {
    await this.sql`
      DELETE FROM workspace_publication_item
      WHERE publication_id = ${publicationId} AND number < ${number}
    `.catch(normalizePostgresError);
  }

  async listReceived(workspaceId: string, sourceWorkspaceId: string) {
    return await this.sql<ReceivedRecordDb[]>`
      SELECT * FROM received_record
      WHERE workspace_id = ${workspaceId} AND source_workspace_id = ${sourceWorkspaceId}
      ORDER BY source_id
    `.catch(normalizePostgresError);
  }

  async getReceived(workspaceId: string, sourceWorkspaceId: string, sourceId: string) {
    const [row] = await this.sql<ReceivedRecordDb[]>`
      SELECT * FROM received_record WHERE workspace_id = ${workspaceId}
        AND source_workspace_id = ${sourceWorkspaceId} AND source_id = ${sourceId}
    `.catch(normalizePostgresError);
    return row ?? null;
  }

  async putReceived(record: ReceivedRecordDb) {
    await this.sql`
      INSERT INTO received_record ${this.sql(record)}
      ON CONFLICT (workspace_id, source_workspace_id, source_id) DO UPDATE SET
        entity_id = excluded.entity_id, role = excluded.role, hash = excluded.hash,
        withdrawn_at = excluded.withdrawn_at, status_before = excluded.status_before,
        detached = excluded.detached
    `.catch(normalizePostgresError);
  }

  async moveReceived(workspaceId: string, from: string, to: string) {
    await this.sql`
      UPDATE received_record SET entity_id = ${to}, detached = detached OR EXISTS (
        SELECT 1 FROM received_record other
        WHERE other.workspace_id = received_record.workspace_id
          AND other.source_workspace_id = received_record.source_workspace_id
          AND other.entity_id = ${to} AND NOT other.detached
      )
      WHERE workspace_id = ${workspaceId} AND entity_id = ${from}
    `.catch(normalizePostgresError);
  }
}
