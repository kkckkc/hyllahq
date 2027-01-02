import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';

/** The columns of the demo ERP, by the attribute each one sets. */
const COLUMNS = {
  'Net weight': 'net_weight',
  Origin: 'country_of_origin',
  'Carton quantity': 'items_per_carton'
};

/**
 * Adds an import source for the ERP whose identifiers the demo products have, to import a file with
 * or push records to. Does nothing when the workspace has sources, so it can be run again. Seed the
 * attributes and entity types first. Returns the number of sources added.
 */
export const seedDemoImportSources = async (db: DatabaseAdapter, workspaceId = 'default') =>
  db.core.transaction(async tx => {
    if ((await tx.importSources.listSources(workspaceId)).length > 0) return 0;
    const ids = new Map(
      (await tx.attributes.listAttributes(workspaceId, false)).map(({ id, code }) => [code, id])
    );
    const now = new Date();
    await tx.importSources.createSource({
      id: randomUUID(),
      workspace_id: workspaceId,
      code: 'erp',
      name: 'ERP',
      match_column: 'Item number',
      match_system: 'erp',
      columns: Object.entries(COLUMNS).map(([column, code]) => {
        const attribute = ids.get(code);
        if (attribute === undefined) {
          throw new Error(`The demo import source needs the attribute '${code}'`);
        }
        return { column, attribute_id: attribute, locale: '*', catalog: '*', channel: '*' };
      }),
      create_spec: null,
      created_at: now,
      updated_at: now
    });
    return 1;
  });
