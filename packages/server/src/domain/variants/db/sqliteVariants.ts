import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import {
  type AttributeRow,
  buildLevels,
  type LevelRow,
  type VariantDefinitionDb,
  type VariantsDatabase
} from './variantsDatabase';

export class SqliteVariantsDatabase extends SqliteDatabaseBase implements VariantsDatabase {
  private load(rows: Record<string, unknown>[]): VariantDefinitionDb[] {
    const levelRows = this.all('SELECT * FROM variant_level', [], row => row as LevelRow);
    const attributeRows = this.all(
      'SELECT * FROM variant_level_attribute ORDER BY position',
      [],
      row => row as AttributeRow
    );
    return rows.map(row => ({
      id: row['id'] as string,
      workspace_id: row['workspace_id'] as string,
      family_id: row['family_id'] as string,
      code: row['code'] as string,
      label: row['label'] as string,
      levels: buildLevels(row['id'] as string, levelRows, attributeRows),
      created_at: new Date(row['created_at'] as string),
      updated_at: new Date(row['updated_at'] as string)
    }));
  }

  async listDefinitions(workspaceId: string, familyId?: string) {
    const rows = this.all(
      `SELECT * FROM variant_definition
       WHERE workspace_id = ? AND (? IS NULL OR family_id = ?) ORDER BY code`,
      [workspaceId, familyId ?? null, familyId ?? null],
      row => row
    );
    return this.load(rows);
  }

  async getDefinition(workspaceId: string, id: string) {
    const row = this.get<Record<string, unknown>>(
      'SELECT * FROM variant_definition WHERE workspace_id = ? AND id = ?',
      [workspaceId, id]
    );
    return row ? (this.load([row])[0] ?? null) : null;
  }

  private insertLevels(definition: Pick<VariantDefinitionDb, 'id' | 'levels'>) {
    definition.levels.forEach((level, index) => {
      const depth = index + 1;
      this.run('INSERT INTO variant_level (definition_id, depth) VALUES (?, ?)', [
        definition.id,
        depth
      ]);
      const entries = [
        ...level.axes.map(attribute => [attribute, 'axis'] as const),
        ...level.attributes.map(attribute => [attribute, 'attribute'] as const)
      ];
      entries.forEach(([attribute, role], position) => {
        this.run(
          `INSERT INTO variant_level_attribute (definition_id, depth, attribute_id, role, position)
           VALUES (?, ?, ?, ?, ?)`,
          [definition.id, depth, attribute, role, position]
        );
      });
    });
  }

  private deleteLevels(id: string) {
    this.run('DELETE FROM variant_level_attribute WHERE definition_id = ?', [id]);
    this.run('DELETE FROM variant_level WHERE definition_id = ?', [id]);
  }

  async createDefinition(definition: VariantDefinitionDb) {
    this.run(
      `INSERT INTO variant_definition (id, workspace_id, family_id, code, label, created_at,
         updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        definition.id,
        definition.workspace_id,
        definition.family_id,
        definition.code,
        definition.label,
        definition.created_at.toISOString(),
        definition.updated_at.toISOString()
      ]
    );
    this.insertLevels(definition);
  }

  async updateDefinition(
    update: Pick<VariantDefinitionDb, 'id' | 'workspace_id' | 'label' | 'levels' | 'updated_at'>
  ) {
    const result = this.run(
      `UPDATE variant_definition SET label = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [update.label, update.updated_at.toISOString(), update.workspace_id, update.id]
    );
    if (result.changes !== 1) return false;
    this.deleteLevels(update.id);
    this.insertLevels(update);
    return true;
  }

  async deleteDefinition(workspaceId: string, id: string) {
    const existing = await this.getDefinition(workspaceId, id);
    if (!existing) return false;
    this.deleteLevels(id);
    this.run('DELETE FROM variant_definition WHERE workspace_id = ? AND id = ?', [workspaceId, id]);
    return true;
  }
}
