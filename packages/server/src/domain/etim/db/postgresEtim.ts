import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { EtimCatalog } from '../../categories/taxonomy/parsedTaxonomy';
import type { EtimClassFeatureDb, EtimDatabase } from './etimDatabase';

/** Rows per statement; below the limit of parameters a statement takes. */
const BATCH = 2000;

type Row = Record<string, string | number | null>;

export class PostgresEtimDatabase extends PostgresDatabaseBase implements EtimDatabase {
  private async insert(table: string, rows: Row[]) {
    for (let start = 0; start < rows.length; start += BATCH) {
      await this.sql`
        INSERT INTO ${this.sql(table)} ${this.sql(rows.slice(start, start + BATCH))}
        ON CONFLICT DO NOTHING
      `.catch(normalizePostgresError);
    }
  }

  async replaceCatalog(workspaceId: string, treeCode: string, catalog: EtimCatalog) {
    for (const table of [
      'etim_class_feature_value',
      'etim_class_feature',
      'etim_value',
      'etim_feature',
      'etim_unit'
    ]) {
      await this.sql`
        DELETE FROM ${this.sql(table)} WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode}
      `.catch(normalizePostgresError);
    }
    const base = { workspace_id: workspaceId, tree_code: treeCode };
    await this.insert(
      'etim_unit',
      catalog.units.map(unit => ({ ...base, ...unit }))
    );
    await this.insert(
      'etim_feature',
      catalog.features.map(feature => ({ ...base, ...feature }))
    );
    await this.insert(
      'etim_value',
      catalog.values.map(value => ({ ...base, ...value }))
    );
    await this.insert(
      'etim_class_feature',
      catalog.classFeatures.map(item => ({
        ...base,
        class_code: item.classCode,
        feature_code: item.featureCode,
        type: item.type,
        unit_code: item.unitCode,
        sort_order: item.sortOrder
      }))
    );
    await this.insert(
      'etim_class_feature_value',
      catalog.classFeatures.flatMap(item =>
        item.valueCodes.map((valueCode, index) => ({
          ...base,
          class_code: item.classCode,
          feature_code: item.featureCode,
          value_code: valueCode,
          sort_order: index
        }))
      )
    );
  }

  async getClassFeatures(workspaceId: string, treeCode: string, classCode: string) {
    const features = await this.sql<
      {
        feature_code: string;
        label: string;
        type: EtimClassFeatureDb['type'];
        sort_order: number;
        unit_code: string | null;
        unit_label: string | null;
        unit_abbreviation: string | null;
      }[]
    >`
      SELECT cf.feature_code, COALESCE(f.label, cf.feature_code) AS label, cf.type, cf.sort_order,
             cf.unit_code, u.label AS unit_label, u.abbreviation AS unit_abbreviation
      FROM etim_class_feature cf
      LEFT JOIN etim_feature f ON f.workspace_id = cf.workspace_id AND f.tree_code = cf.tree_code
        AND f.code = cf.feature_code
      LEFT JOIN etim_unit u ON u.workspace_id = cf.workspace_id AND u.tree_code = cf.tree_code
        AND u.code = cf.unit_code
      WHERE cf.workspace_id = ${workspaceId} AND cf.tree_code = ${treeCode}
        AND cf.class_code = ${classCode}
      ORDER BY cf.sort_order, cf.feature_code
    `.catch(normalizePostgresError);
    const values = await this.sql<{ feature_code: string; code: string; label: string }[]>`
      SELECT v.feature_code, v.value_code AS code, COALESCE(e.label, v.value_code) AS label
      FROM etim_class_feature_value v
      LEFT JOIN etim_value e ON e.workspace_id = v.workspace_id AND e.tree_code = v.tree_code
        AND e.code = v.value_code
      WHERE v.workspace_id = ${workspaceId} AND v.tree_code = ${treeCode}
        AND v.class_code = ${classCode}
      ORDER BY v.sort_order
    `.catch(normalizePostgresError);
    return features.map(
      (row): EtimClassFeatureDb => ({
        feature_code: row.feature_code,
        label: row.label,
        type: row.type,
        sort_order: row.sort_order,
        unit:
          row.unit_code === null
            ? null
            : {
                code: row.unit_code,
                label: row.unit_label ?? row.unit_code,
                abbreviation: row.unit_abbreviation ?? row.unit_code
              },
        values: values
          .filter(value => value.feature_code === row.feature_code)
          .map(value => ({ code: value.code, label: value.label }))
      })
    );
  }
}
