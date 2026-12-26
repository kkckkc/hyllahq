import { readPublicationSelections } from '../../filters/storedFilters';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type NewVersionDb,
  parseMappings,
  parsePublicationModel,
  type PublicationAssetDb,
  type PublicationItemDb,
  type PublicationVersionDb,
  type PublishedOffer,
  type ReceivedAssetDb,
  type ReceivedRecordDb,
  type VersionCapture,
  versionColumns,
  versionTables,
  type WorkspacePublicationDb,
  type WorkspacePublicationsDatabase
} from './workspacePublicationsDatabase';

const dateOrNull = (value: unknown) => (value == null ? null : new Date(value as string));

const mapPublication = (row: Record<string, unknown>): WorkspacePublicationDb => ({
  ...(row as WorkspacePublicationDb),
  selections: readPublicationSelections(JSON.parse(row['selections'] as string)),
  excluded_ids: JSON.parse(row['excluded_ids'] as string),
  withdraw_unmatched: row['withdraw_unmatched'] === 1,
  auto_apply: row['auto_apply'] === 1,
  mappings: parseMappings(row['mappings'] as string),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapVersion = (row: Record<string, unknown>): PublicationVersionDb => ({
  ...(row as PublicationVersionDb),
  notes: JSON.parse(row['notes'] as string),
  created_at: new Date(row['created_at'] as string),
  captured_at: dateOrNull(row['captured_at']),
  applied_at: dateOrNull(row['applied_at'])
});

const mapItem = (row: Record<string, unknown>): PublicationItemDb => ({
  ...(row as PublicationItemDb),
  data: JSON.parse(row['data'] as string)
});

const mapReceived = (row: Record<string, unknown>): ReceivedRecordDb => ({
  ...(row as ReceivedRecordDb),
  withdrawn_at: dateOrNull(row['withdrawn_at']),
  detached: row['detached'] === 1,
  links: row['links'] == null ? null : JSON.parse(row['links'] as string),
  relations: row['relations'] == null ? null : JSON.parse(row['relations'] as string),
  placements: row['placements'] == null ? null : JSON.parse(row['placements'] as string)
});

const mapAsset = (row: Record<string, unknown>): PublicationAssetDb => ({
  ...(row as PublicationAssetDb),
  data: JSON.parse(row['data'] as string)
});

const mapReceivedAsset = (row: Record<string, unknown>): ReceivedAssetDb => ({
  ...(row as ReceivedAssetDb),
  state: JSON.parse(row['state'] as string),
  detached: row['detached'] === 1
});

export class SqliteWorkspacePublicationsDatabase
  extends SqliteDatabaseBase
  implements WorkspacePublicationsDatabase
{
  async listBySource(workspaceId: string) {
    return this.all(
      'SELECT * FROM workspace_publication WHERE workspace_id = ? ORDER BY name, id',
      [workspaceId],
      mapPublication
    );
  }

  async listByTarget(workspaceId: string) {
    return this.all(
      'SELECT * FROM workspace_publication WHERE target_workspace_id = ? ORDER BY name, id',
      [workspaceId],
      mapPublication
    );
  }

  async getPublication(id: string) {
    return this.get('SELECT * FROM workspace_publication WHERE id = ?', [id], mapPublication);
  }

  // Transactions are serialized, so there is nothing to lock
  async getPublicationForUpdate(id: string) {
    return this.getPublication(id);
  }

  async createPublication(publication: WorkspacePublicationDb) {
    this.run(
      `INSERT INTO workspace_publication (id, workspace_id, target_workspace_id, name, selections,
         excluded_ids, status, auto_apply, created_by, accepted_by, mappings, created_at,
         updated_at, withdraw_unmatched)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        publication.id,
        publication.workspace_id,
        publication.target_workspace_id,
        publication.name,
        JSON.stringify(publication.selections),
        JSON.stringify(publication.excluded_ids),
        publication.status,
        publication.auto_apply ? 1 : 0,
        publication.created_by,
        publication.accepted_by,
        JSON.stringify(publication.mappings),
        publication.created_at.toISOString(),
        publication.updated_at.toISOString(),
        publication.withdraw_unmatched ? 1 : 0
      ]
    );
  }

  async updatePublication(publication: WorkspacePublicationDb) {
    return (
      this.run(
        `UPDATE workspace_publication SET name = ?, selections = ?, excluded_ids = ?, status = ?,
           auto_apply = ?, accepted_by = ?, mappings = ?, updated_at = ?,
           withdraw_unmatched = ? WHERE id = ?`,
        [
          publication.name,
          JSON.stringify(publication.selections),
          JSON.stringify(publication.excluded_ids),
          publication.status,
          publication.auto_apply ? 1 : 0,
          publication.accepted_by,
          JSON.stringify(publication.mappings),
          publication.updated_at.toISOString(),
          publication.withdraw_unmatched ? 1 : 0,
          publication.id
        ]
      ).changes === 1
    );
  }

  async deletePublication(id: string) {
    return this.run('DELETE FROM workspace_publication WHERE id = ?', [id]).changes === 1;
  }

  async createVersion(version: NewVersionDb) {
    this.run(
      `INSERT INTO workspace_publication_version (publication_id, number, created_by, token_id,
         created_at, capture_run_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, '[]')`,
      [
        version.publication_id,
        version.number,
        version.created_by,
        version.token_id,
        version.created_at.toISOString(),
        version.capture_run_id
      ]
    );
  }

  async listVersions(publicationId: string, limit: number) {
    return this.all(
      `SELECT ${versionColumns} FROM ${versionTables}
       WHERE v.publication_id = ? ORDER BY v.number DESC LIMIT ?`,
      [publicationId, limit],
      mapVersion
    );
  }

  async getVersion(publicationId: string, number: number) {
    return this.get(
      `SELECT ${versionColumns} FROM ${versionTables} WHERE v.publication_id = ? AND v.number = ?`,
      [publicationId, number],
      mapVersion
    );
  }

  async getModel(publicationId: string, number: number) {
    const row = this.get<{ model: string | null }>(
      'SELECT model FROM workspace_publication_version WHERE publication_id = ? AND number = ?',
      [publicationId, number]
    );
    return row?.model == null ? null : parsePublicationModel(row.model);
  }

  async getOffer(publicationId: string, number: number) {
    const row = this.get<{ offer: string | null }>(
      'SELECT offer FROM workspace_publication_version WHERE publication_id = ? AND number = ?',
      [publicationId, number]
    );
    return row?.offer == null ? null : (JSON.parse(row.offer) as PublishedOffer);
  }

  private newest(publicationId: string, column: 'applied_at' | 'captured_at' | 'apply_run_id') {
    return (
      this.get<{ number: number | null }>(
        `SELECT MAX(number) AS number FROM workspace_publication_version
         WHERE publication_id = ? AND ${column} IS NOT NULL`,
        [publicationId]
      )?.number ?? null
    );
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
    for (const item of items) {
      this.run(
        `INSERT INTO workspace_publication_item (publication_id, number, ordinal, source_id, role,
           hash, data)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          publicationId,
          number,
          item.ordinal,
          item.source_id,
          item.role,
          item.hash,
          JSON.stringify(item.data)
        ]
      );
    }
  }

  async getContentHash(publicationId: string, number: number) {
    return (
      this.get<{ content_hash: string | null }>(
        `SELECT content_hash FROM workspace_publication_version
         WHERE publication_id = ? AND number = ?`,
        [publicationId, number]
      )?.content_hash ?? null
    );
  }

  async completeCapture(publicationId: string, number: number, capture: VersionCapture) {
    return (
      this.run(
        `UPDATE workspace_publication_version SET captured_at = ?, model = ?, notes = ?,
           selected_records = ?, referenced_records = ?, asset_count = ?, offer = ?, kept_ids = ?,
           content_hash = ?
         WHERE publication_id = ? AND number = ? AND captured_at IS NULL`,
        [
          capture.captured_at.toISOString(),
          JSON.stringify(capture.model),
          JSON.stringify(capture.notes),
          capture.selected_records,
          capture.referenced_records,
          capture.asset_count,
          JSON.stringify(capture.offer),
          JSON.stringify(capture.kept_ids),
          capture.content_hash ?? null,
          publicationId,
          number
        ]
      ).changes === 1
    );
  }

  async setApplyRun(
    publicationId: string,
    number: number,
    run: { run_id: string; token_id: string | null }
  ) {
    this.run(
      `UPDATE workspace_publication_version SET apply_run_id = ?, apply_token_id = ?
       WHERE publication_id = ? AND number = ?`,
      [run.run_id, run.token_id, publicationId, number]
    );
  }

  async markApplied(publicationId: string, number: number, at: Date) {
    this.run(
      `UPDATE workspace_publication_version SET applied_at = ?
       WHERE publication_id = ? AND number = ?`,
      [at.toISOString(), publicationId, number]
    );
  }

  async listItems(publicationId: string, number: number, afterOrdinal: number, limit: number) {
    return this.all(
      `SELECT ordinal, source_id, role, hash, data FROM workspace_publication_item
       WHERE publication_id = ? AND number = ? AND ordinal > ? ORDER BY ordinal LIMIT ?`,
      [publicationId, number, afterOrdinal, limit],
      mapItem
    );
  }

  async listItemIds(publicationId: string, number: number) {
    return this.all(
      `SELECT source_id, role, hash FROM workspace_publication_item
       WHERE publication_id = ? AND number = ? ORDER BY ordinal`,
      [publicationId, number],
      row => row as Pick<PublicationItemDb, 'source_id' | 'role' | 'hash'>
    );
  }

  async getKeptIds(publicationId: string, number: number) {
    return (
      this.get(
        `SELECT kept_ids FROM workspace_publication_version
         WHERE publication_id = ? AND number = ?`,
        [publicationId, number],
        row => JSON.parse(row['kept_ids'] as string) as string[]
      ) ?? []
    );
  }

  async insertAssets(publicationId: string, number: number, assets: readonly PublicationAssetDb[]) {
    for (const asset of assets) {
      this.run(
        `INSERT INTO workspace_publication_asset (publication_id, number, ordinal, source_id, data)
         VALUES (?, ?, ?, ?, ?)`,
        [publicationId, number, asset.ordinal, asset.source_id, JSON.stringify(asset.data)]
      );
    }
  }

  async listAssets(publicationId: string, number: number, afterOrdinal: number, limit: number) {
    return this.all(
      `SELECT ordinal, source_id, data FROM workspace_publication_asset
       WHERE publication_id = ? AND number = ? AND ordinal > ? ORDER BY ordinal LIMIT ?`,
      [publicationId, number, afterOrdinal, limit],
      mapAsset
    );
  }

  async deleteItemsBefore(publicationId: string, number: number) {
    this.run('DELETE FROM workspace_publication_asset WHERE publication_id = ? AND number < ?', [
      publicationId,
      number
    ]);
    this.run('DELETE FROM workspace_publication_item WHERE publication_id = ? AND number < ?', [
      publicationId,
      number
    ]);
  }

  async listReceived(workspaceId: string, sourceWorkspaceId: string) {
    return this.all(
      `SELECT * FROM received_record WHERE workspace_id = ? AND source_workspace_id = ?
       ORDER BY source_id`,
      [workspaceId, sourceWorkspaceId],
      mapReceived
    );
  }

  async getReceived(workspaceId: string, sourceWorkspaceId: string, sourceId: string) {
    return this.get(
      `SELECT * FROM received_record
       WHERE workspace_id = ? AND source_workspace_id = ? AND source_id = ?`,
      [workspaceId, sourceWorkspaceId, sourceId],
      mapReceived
    );
  }

  async putReceived(record: ReceivedRecordDb) {
    this.run(
      `INSERT INTO received_record (workspace_id, source_workspace_id, source_id, entity_id, role,
         hash, withdrawn_at, status_before, detached, received_family_id, received_parent_id, links, relations, placements)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, source_workspace_id, source_id) DO UPDATE SET
         entity_id = excluded.entity_id, role = excluded.role, hash = excluded.hash,
         withdrawn_at = excluded.withdrawn_at, status_before = excluded.status_before,
         detached = excluded.detached, received_family_id = excluded.received_family_id,
         received_parent_id = excluded.received_parent_id, links = excluded.links, relations = excluded.relations,
         placements = excluded.placements`,
      [
        record.workspace_id,
        record.source_workspace_id,
        record.source_id,
        record.entity_id,
        record.role,
        record.hash,
        record.withdrawn_at?.toISOString() ?? null,
        record.status_before,
        record.detached ? 1 : 0,
        record.received_family_id,
        record.received_parent_id,
        record.links === null ? null : JSON.stringify(record.links),
        record.relations === null ? null : JSON.stringify(record.relations),
        record.placements === null ? null : JSON.stringify(record.placements)
      ]
    );
  }

  async clearReceivedHashes(workspaceId: string, sourceWorkspaceId: string) {
    this.run(
      'UPDATE received_record SET hash = NULL WHERE workspace_id = ? AND source_workspace_id = ?',
      [workspaceId, sourceWorkspaceId]
    );
  }

  async moveReceived(workspaceId: string, from: string, to: string) {
    this.run(
      `UPDATE received_record SET entity_id = ?, received_family_id = NULL,
         received_parent_id = NULL, detached = CASE WHEN detached = 1 OR EXISTS (
           SELECT 1 FROM received_record other
           WHERE other.workspace_id = received_record.workspace_id
             AND other.source_workspace_id = received_record.source_workspace_id
             AND other.entity_id = ? AND other.detached = 0
         ) THEN 1 ELSE 0 END
       WHERE workspace_id = ? AND entity_id = ?`,
      [to, to, workspaceId, from]
    );
  }

  async getReceivedAsset(workspaceId: string, sourceWorkspaceId: string, sourceId: string) {
    return this.get(
      `SELECT * FROM received_asset
       WHERE workspace_id = ? AND source_workspace_id = ? AND source_id = ?`,
      [workspaceId, sourceWorkspaceId, sourceId],
      mapReceivedAsset
    );
  }

  async putReceivedAsset(asset: ReceivedAssetDb) {
    this.run(
      `INSERT INTO received_asset (workspace_id, source_workspace_id, source_id, asset_id, state,
         detached)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, source_workspace_id, source_id) DO UPDATE SET
         asset_id = excluded.asset_id, state = excluded.state, detached = excluded.detached`,
      [
        asset.workspace_id,
        asset.source_workspace_id,
        asset.source_id,
        asset.asset_id,
        JSON.stringify(asset.state),
        asset.detached ? 1 : 0
      ]
    );
  }

  async moveReceivedAsset(workspaceId: string, from: string, to: string) {
    this.run(
      'UPDATE received_asset SET asset_id = ?, detached = 1 WHERE workspace_id = ? AND asset_id = ?',
      [to, workspaceId, from]
    );
  }
}
