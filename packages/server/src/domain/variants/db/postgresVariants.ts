import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import { buildLevels, type VariantDefinitionDb, type VariantsDatabase } from './variantsDatabase';

type DefinitionRow = Omit<VariantDefinitionDb, 'levels'>;

export class PostgresVariantsDatabase extends PostgresDatabaseBase implements VariantsDatabase {
  private async load(rows: DefinitionRow[]): Promise<VariantDefinitionDb[]> {
    if (rows.length === 0) return [];
    const ids = rows.map(row => row.id);
    const [levelRows, attributeRows] = await Promise.all([
      this.sql<{ definition_id: string; depth: number }[]>`
        SELECT * FROM variant_level WHERE definition_id IN ${this.sql(ids)}
      `,
      this.sql<
        {
          definition_id: string;
          depth: number;
          attribute_id: string;
          role: 'axis' | 'attribute';
        }[]
      >`
        SELECT * FROM variant_level_attribute WHERE definition_id IN ${this.sql(ids)}
        ORDER BY position
      `
    ]).catch(normalizePostgresError);
    return rows.map(row => ({
      ...row,
      levels: buildLevels(row.id, levelRows, attributeRows)
    }));
  }

  async listDefinitions(workspaceId: string, familyId?: string) {
    const rows = await this.sql<DefinitionRow[]>`
      SELECT * FROM variant_definition
      WHERE workspace_id = ${workspaceId}
        AND (${familyId ?? null}::text IS NULL OR family_id = ${familyId ?? null})
      ORDER BY code
    `.catch(normalizePostgresError);
    return this.load(rows);
  }

  async getDefinition(workspaceId: string, id: string) {
    const rows = await this.sql<DefinitionRow[]>`
      SELECT * FROM variant_definition WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return (await this.load(rows))[0] ?? null;
  }

  private async insertLevels({ id, levels }: Pick<VariantDefinitionDb, 'id' | 'levels'>) {
    for (const [index, level] of levels.entries()) {
      const depth = index + 1;
      await this
        .sql`INSERT INTO variant_level (definition_id, depth) VALUES (${id}, ${depth})`.catch(
        normalizePostgresError
      );
      const entries = [
        ...level.axes.map(attribute => [attribute, 'axis'] as const),
        ...level.attributes.map(attribute => [attribute, 'attribute'] as const)
      ];
      for (const [position, [attribute, role]] of entries.entries()) {
        await this.sql`
          INSERT INTO variant_level_attribute (definition_id, depth, attribute_id, role, position)
          VALUES (${id}, ${depth}, ${attribute}, ${role}, ${position})
        `.catch(normalizePostgresError);
      }
    }
  }

  private async deleteLevels(id: string) {
    await this.sql`DELETE FROM variant_level_attribute WHERE definition_id = ${id}`.catch(
      normalizePostgresError
    );
    await this.sql`DELETE FROM variant_level WHERE definition_id = ${id}`.catch(
      normalizePostgresError
    );
  }

  async createDefinition({ levels, ...definition }: VariantDefinitionDb) {
    await this.sql`INSERT INTO variant_definition ${this.sql(definition)}`.catch(
      normalizePostgresError
    );
    await this.insertLevels({ id: definition.id, levels });
  }

  async updateDefinition(
    update: Pick<VariantDefinitionDb, 'id' | 'workspace_id' | 'label' | 'levels' | 'updated_at'>
  ) {
    const result = await this.sql`
      UPDATE variant_definition SET label = ${update.label}, updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    await this.deleteLevels(update.id);
    await this.insertLevels(update);
    return true;
  }

  async deleteDefinition(workspaceId: string, id: string) {
    if (!(await this.getDefinition(workspaceId, id))) return false;
    await this.deleteLevels(id);
    await this.sql`
      DELETE FROM variant_definition WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return true;
  }
}
