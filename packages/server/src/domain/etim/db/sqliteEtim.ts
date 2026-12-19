import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { EtimCatalog } from '../../categories/taxonomy/parsedTaxonomy';
import type { EtimClassFeatureDb, EtimDatabase } from './etimDatabase';

const TABLES = [
  'etim_class_feature_value',
  'etim_class_feature',
  'etim_value',
  'etim_feature',
  'etim_unit'
];

export class SqliteEtimDatabase extends SqliteDatabaseBase implements EtimDatabase {
  async replaceCatalog(workspaceId: string, treeCode: string, catalog: EtimCatalog) {
    for (const table of TABLES) {
      this.run(`DELETE FROM ${table} WHERE workspace_id = ? AND tree_code = ?`, [
        workspaceId,
        treeCode
      ]);
    }
    const base = [workspaceId, treeCode];
    for (const unit of catalog.units) {
      this.run(
        'INSERT INTO etim_unit (workspace_id, tree_code, code, label, abbreviation) VALUES (?, ?, ?, ?, ?)',
        [...base, unit.code, unit.label, unit.abbreviation]
      );
    }
    for (const feature of catalog.features) {
      this.run(
        'INSERT INTO etim_feature (workspace_id, tree_code, code, label) VALUES (?, ?, ?, ?)',
        [...base, feature.code, feature.label]
      );
    }
    for (const value of catalog.values) {
      this.run(
        'INSERT INTO etim_value (workspace_id, tree_code, code, label) VALUES (?, ?, ?, ?)',
        [...base, value.code, value.label]
      );
    }
    for (const item of catalog.classFeatures) {
      this.run(
        `INSERT OR IGNORE INTO etim_class_feature
           (workspace_id, tree_code, class_code, feature_code, type, unit_code, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [...base, item.classCode, item.featureCode, item.type, item.unitCode, item.sortOrder]
      );
      for (const [index, valueCode] of item.valueCodes.entries()) {
        this.run(
          `INSERT OR IGNORE INTO etim_class_feature_value
             (workspace_id, tree_code, class_code, feature_code, value_code, sort_order)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [...base, item.classCode, item.featureCode, valueCode, index]
        );
      }
    }
  }

  async getClassFeatures(workspaceId: string, treeCode: string, classCode: string) {
    const params = [workspaceId, treeCode, classCode];
    const features = this.all(
      `SELECT cf.feature_code, COALESCE(f.label, cf.feature_code) AS label, cf.type, cf.sort_order,
              cf.unit_code, u.label AS unit_label, u.abbreviation AS unit_abbreviation
       FROM etim_class_feature cf
       LEFT JOIN etim_feature f ON f.workspace_id = cf.workspace_id AND f.tree_code = cf.tree_code
         AND f.code = cf.feature_code
       LEFT JOIN etim_unit u ON u.workspace_id = cf.workspace_id AND u.tree_code = cf.tree_code
         AND u.code = cf.unit_code
       WHERE cf.workspace_id = ? AND cf.tree_code = ? AND cf.class_code = ?
       ORDER BY cf.sort_order, cf.feature_code`,
      params,
      row => row
    );
    const values = this.all(
      `SELECT v.feature_code, v.value_code AS code, COALESCE(e.label, v.value_code) AS label
       FROM etim_class_feature_value v
       LEFT JOIN etim_value e ON e.workspace_id = v.workspace_id AND e.tree_code = v.tree_code
         AND e.code = v.value_code
       WHERE v.workspace_id = ? AND v.tree_code = ? AND v.class_code = ?
       ORDER BY v.sort_order`,
      params,
      row => row
    );
    return features.map(
      (row): EtimClassFeatureDb => ({
        feature_code: row['feature_code'] as string,
        label: row['label'] as string,
        type: row['type'] as EtimClassFeatureDb['type'],
        sort_order: row['sort_order'] as number,
        unit:
          row['unit_code'] === null
            ? null
            : {
                code: row['unit_code'] as string,
                label: (row['unit_label'] as string | null) ?? (row['unit_code'] as string),
                abbreviation:
                  (row['unit_abbreviation'] as string | null) ?? (row['unit_code'] as string)
              },
        values: values
          .filter(value => value['feature_code'] === row['feature_code'])
          .map(value => ({ code: value['code'] as string, label: value['label'] as string }))
      })
    );
  }
}
