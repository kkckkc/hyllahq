import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  RelationDb,
  RelationEndCount,
  RelationsDatabase,
  RelationTypeDb
} from './relationsDatabase';

// JSON is kept in TEXT columns, as in SQLite, so both drivers store the same thing.
type TypeRow = Omit<RelationTypeDb, 'source_entity_types' | 'target_entity_types' | 'fields'> & {
  source_entity_types: string;
  target_entity_types: string;
  fields: string;
};
type RelationRow = Omit<RelationDb, 'data'> & { data: string };

const mapType = (row: TypeRow): RelationTypeDb => ({
  ...row,
  source_entity_types: JSON.parse(row.source_entity_types),
  target_entity_types: JSON.parse(row.target_entity_types),
  fields: JSON.parse(row.fields)
});

const mapRelation = (row: RelationRow): RelationDb => ({
  ...row,
  data: JSON.parse(row.data)
});

export class PostgresRelationsDatabase extends PostgresDatabaseBase implements RelationsDatabase {
  async listTypes(workspaceId: string) {
    const rows = await this.sql<TypeRow[]>`
      SELECT * FROM relation_type WHERE workspace_id = ${workspaceId} ORDER BY sort_order, code
    `.catch(normalizePostgresError);
    return rows.map(mapType);
  }

  async getType(workspaceId: string, code: string) {
    const rows = await this.sql<TypeRow[]>`
      SELECT * FROM relation_type WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ? mapType(rows[0]) : null;
  }

  async getTypeForUse(workspaceId: string, code: string) {
    const rows = await this.sql<TypeRow[]>`
      SELECT * FROM relation_type WHERE workspace_id = ${workspaceId} AND code = ${code}
      FOR KEY SHARE
    `.catch(normalizePostgresError);
    return rows[0] ? mapType(rows[0]) : null;
  }

  async getTypeForUpdate(workspaceId: string, code: string) {
    const rows = await this.sql<TypeRow[]>`
      SELECT * FROM relation_type WHERE workspace_id = ${workspaceId} AND code = ${code}
      FOR UPDATE
    `.catch(normalizePostgresError);
    return rows[0] ? mapType(rows[0]) : null;
  }

  async createType(type: RelationTypeDb) {
    await this.sql`
      INSERT INTO relation_type ${this.sql({
        ...type,
        source_entity_types: JSON.stringify(type.source_entity_types),
        target_entity_types: JSON.stringify(type.target_entity_types),
        fields: JSON.stringify(type.fields)
      })}
    `.catch(normalizePostgresError);
  }

  async updateType(type: Omit<RelationTypeDb, 'created_at'>) {
    await this.sql`
      UPDATE relation_type
      SET label = ${type.label}, source_label = ${type.source_label},
          target_label = ${type.target_label},
          source_entity_types = ${JSON.stringify(type.source_entity_types)},
          target_entity_types = ${JSON.stringify(type.target_entity_types)},
          fields = ${JSON.stringify(type.fields)},
          unique_endpoint_pair = ${type.unique_endpoint_pair}, acyclic = ${type.acyclic},
          sort_order = ${type.sort_order}
      WHERE workspace_id = ${type.workspace_id} AND code = ${type.code}
    `.catch(normalizePostgresError);
  }

  async deleteType(workspaceId: string, code: string) {
    const rows = await this.sql`
      DELETE FROM relation_type WHERE workspace_id = ${workspaceId} AND code = ${code}
      RETURNING code
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async getRelation(workspaceId: string, id: string) {
    const rows = await this.sql<RelationRow[]>`
      SELECT * FROM entity_relation WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapRelation(rows[0]) : null;
  }

  async createRelation(relation: RelationDb) {
    await this.sql`
      INSERT INTO entity_relation ${this.sql({ ...relation, data: JSON.stringify(relation.data) })}
    `.catch(normalizePostgresError);
  }

  async updateRelation(relation: Pick<RelationDb, 'workspace_id' | 'id' | 'data' | 'sort_order'>) {
    await this.sql`
      UPDATE entity_relation
      SET data = ${JSON.stringify(relation.data)}, sort_order = ${relation.sort_order}
      WHERE workspace_id = ${relation.workspace_id} AND id = ${relation.id}
    `.catch(normalizePostgresError);
  }

  async deleteRelation(workspaceId: string, id: string) {
    const rows = await this.sql`
      DELETE FROM entity_relation WHERE workspace_id = ${workspaceId} AND id = ${id} RETURNING id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listForEntity(workspaceId: string, entityId: string) {
    const rows = await this.sql<RelationRow[]>`
      SELECT r.* FROM entity_relation r
      JOIN relation_type t ON t.workspace_id = r.workspace_id AND t.code = r.type_code
      WHERE r.workspace_id = ${workspaceId}
        AND (r.source_entity_id = ${entityId} OR r.target_entity_id = ${entityId})
      ORDER BY t.sort_order, t.code, r.sort_order, r.created_at, r.id
    `.catch(normalizePostgresError);
    return rows.map(mapRelation);
  }

  async listByType(workspaceId: string, typeCode: string) {
    const rows = await this.sql<RelationRow[]>`
      SELECT * FROM entity_relation WHERE workspace_id = ${workspaceId} AND type_code = ${typeCode}
    `.catch(normalizePostgresError);
    return rows.map(mapRelation);
  }

  async countEnds(workspaceId: string, typeCode: string) {
    return await this.sql<RelationEndCount[]>`
      SELECT 'source' AS side, t.code, t.label, COUNT(*)::int AS count
      FROM entity_relation r
      JOIN entity e ON e.workspace_id = r.workspace_id AND e.id = r.source_entity_id
      JOIN entity_type t ON t.workspace_id = e.workspace_id AND t.id = e.entity_type_id
      WHERE r.workspace_id = ${workspaceId} AND r.type_code = ${typeCode}
      GROUP BY t.code, t.label
      UNION ALL
      SELECT 'target' AS side, t.code, t.label, COUNT(*)::int AS count
      FROM entity_relation r
      JOIN entity e ON e.workspace_id = r.workspace_id AND e.id = r.target_entity_id
      JOIN entity_type t ON t.workspace_id = e.workspace_id AND t.id = e.entity_type_id
      WHERE r.workspace_id = ${workspaceId} AND r.type_code = ${typeCode}
      GROUP BY t.code, t.label
      ORDER BY side, code
    `.catch(normalizePostgresError);
  }
}
