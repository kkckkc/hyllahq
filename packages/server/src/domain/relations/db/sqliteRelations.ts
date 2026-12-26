import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  RelationDb,
  RelationEndCount,
  RelationsDatabase,
  RelationTypeDb
} from './relationsDatabase';

const mapType = (row: Record<string, unknown>): RelationTypeDb => ({
  ...(row as unknown as RelationTypeDb),
  source_entity_types: JSON.parse(row['source_entity_types'] as string),
  target_entity_types: JSON.parse(row['target_entity_types'] as string),
  fields: JSON.parse(row['fields'] as string),
  unique_endpoint_pair: row['unique_endpoint_pair'] === 1,
  acyclic: row['acyclic'] === 1,
  created_at: new Date(row['created_at'] as string)
});

const mapRelation = (row: Record<string, unknown>): RelationDb => ({
  ...(row as unknown as RelationDb),
  data: JSON.parse(row['data'] as string),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteRelationsDatabase extends SqliteDatabaseBase implements RelationsDatabase {
  async listTypes(workspaceId: string) {
    return this.all(
      'SELECT * FROM relation_type WHERE workspace_id = ? ORDER BY sort_order, code',
      [workspaceId],
      mapType
    );
  }

  async getType(workspaceId: string, code: string) {
    return this.get(
      'SELECT * FROM relation_type WHERE workspace_id = ? AND code = ?',
      [workspaceId, code],
      mapType
    );
  }

  // The surrounding BEGIN IMMEDIATE transaction already reserves the database for writing.
  async getTypeForUse(workspaceId: string, code: string) {
    return this.getType(workspaceId, code);
  }

  async getTypeForUpdate(workspaceId: string, code: string) {
    return this.getType(workspaceId, code);
  }

  async createType(type: RelationTypeDb) {
    this.run(
      `INSERT INTO relation_type
         (workspace_id, code, label, source_label, target_label, source_entity_types,
          target_entity_types, fields, unique_endpoint_pair, acyclic, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        type.workspace_id,
        type.code,
        type.label,
        type.source_label,
        type.target_label,
        JSON.stringify(type.source_entity_types),
        JSON.stringify(type.target_entity_types),
        JSON.stringify(type.fields),
        type.unique_endpoint_pair ? 1 : 0,
        type.acyclic ? 1 : 0,
        type.sort_order,
        type.created_at.toISOString()
      ]
    );
  }

  async updateType(type: Omit<RelationTypeDb, 'created_at'>) {
    this.run(
      `UPDATE relation_type SET label = ?, source_label = ?, target_label = ?,
         source_entity_types = ?, target_entity_types = ?, fields = ?,
         unique_endpoint_pair = ?, acyclic = ?, sort_order = ?
       WHERE workspace_id = ? AND code = ?`,
      [
        type.label,
        type.source_label,
        type.target_label,
        JSON.stringify(type.source_entity_types),
        JSON.stringify(type.target_entity_types),
        JSON.stringify(type.fields),
        type.unique_endpoint_pair ? 1 : 0,
        type.acyclic ? 1 : 0,
        type.sort_order,
        type.workspace_id,
        type.code
      ]
    );
  }

  async deleteType(workspaceId: string, code: string) {
    return (
      this.run('DELETE FROM relation_type WHERE workspace_id = ? AND code = ?', [workspaceId, code])
        .changes > 0
    );
  }

  async getRelation(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM entity_relation WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapRelation
    );
  }

  async createRelation(relation: RelationDb) {
    this.run(
      `INSERT INTO entity_relation
         (workspace_id, id, type_code, source_entity_id, target_entity_id, data, sort_order,
          created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        relation.workspace_id,
        relation.id,
        relation.type_code,
        relation.source_entity_id,
        relation.target_entity_id,
        JSON.stringify(relation.data),
        relation.sort_order,
        relation.created_at.toISOString()
      ]
    );
  }

  async updateRelation(relation: Pick<RelationDb, 'workspace_id' | 'id' | 'data' | 'sort_order'>) {
    this.run(
      'UPDATE entity_relation SET data = ?, sort_order = ? WHERE workspace_id = ? AND id = ?',
      [JSON.stringify(relation.data), relation.sort_order, relation.workspace_id, relation.id]
    );
  }

  async deleteRelation(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM entity_relation WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes > 0
    );
  }

  async listForEntity(workspaceId: string, entityId: string) {
    return this.all(
      `SELECT r.* FROM entity_relation r
       JOIN relation_type t ON t.workspace_id = r.workspace_id AND t.code = r.type_code
       WHERE r.workspace_id = ? AND (r.source_entity_id = ? OR r.target_entity_id = ?)
       ORDER BY t.sort_order, t.code, r.sort_order, r.created_at, r.id`,
      [workspaceId, entityId, entityId],
      mapRelation
    );
  }

  async listByType(workspaceId: string, typeCode: string) {
    return this.all(
      'SELECT * FROM entity_relation WHERE workspace_id = ? AND type_code = ?',
      [workspaceId, typeCode],
      mapRelation
    );
  }

  async countEnds(workspaceId: string, typeCode: string) {
    return this.all(
      `SELECT 'source' AS side, t.code, t.label, COUNT(*) AS count
      FROM entity_relation r
      JOIN entity e ON e.workspace_id = r.workspace_id AND e.id = r.source_entity_id
      JOIN entity_type t ON t.workspace_id = e.workspace_id AND t.id = e.entity_type_id
      WHERE r.workspace_id = ? AND r.type_code = ?
      GROUP BY t.code, t.label
      UNION ALL
      SELECT 'target' AS side, t.code, t.label, COUNT(*) AS count
      FROM entity_relation r
      JOIN entity e ON e.workspace_id = r.workspace_id AND e.id = r.target_entity_id
      JOIN entity_type t ON t.workspace_id = e.workspace_id AND t.id = e.entity_type_id
      WHERE r.workspace_id = ? AND r.type_code = ?
      GROUP BY t.code, t.label
      ORDER BY side, code`,
      [workspaceId, typeCode, workspaceId, typeCode],
      row => row as RelationEndCount
    );
  }
}
