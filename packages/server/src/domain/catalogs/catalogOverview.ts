import type { CatalogOverview } from '@hyllahq/api-types/catalogsContract';
import { type Access, authorize, localesAnywhere, scopeOf } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import {
  groupsByAttribute,
  isViewable,
  viewableAttributesAnywhere
} from '../workspace/recordAccess';

type ValueCounts = { records: number; defaulted: number };

/**
 * How many records have a value for the catalog, by attribute, set on them or written by a rule. As for the values themselves, one
 * grant has to cover the catalogs of the record, the locale and the groups of the attribute.
 */
const countValues = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  code: string
): Promise<Map<string, ValueCounts>> => {
  const all = await db.catalogs.listCatalogValues(workspace, code);
  let readable = all;
  if (!authorize(access, 'data.view')) {
    const [groups, memberships] = await Promise.all([
      groupsByAttribute(db, workspace),
      db.catalogs.listEffectiveForEntities(workspace, [...new Set(all.map(row => row.entity_id))])
    ]);
    const catalogs = Map.groupBy(memberships, row => row.entity_id);
    readable = all.filter(row =>
      authorize(access, 'data.view', {
        catalogs: (catalogs.get(row.entity_id) ?? []).map(one => one.catalog_code),
        locale: row.locale,
        attributeGroups: groups.get(row.attribute_id) ?? []
      })
    );
  }
  const recordsIn = (rows: typeof all) => new Set(rows.map(row => row.entity_id)).size;
  return new Map(
    [...Map.groupBy(readable, row => row.attribute_id)].map(([id, rows]) => [
      id,
      {
        records: recordsIn(rows.filter(row => !row.by_rule)),
        defaulted: recordsIn(rows.filter(row => row.by_rule))
      }
    ])
  );
};

/** What the page of a catalog shows, counting only what the user can see. */
export const catalogOverview = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  code: string
): Promise<CatalogOverview> => {
  const scope = scopeOf(access, 'data.view');
  const within = [[code], ...(scope === 'all' ? [] : [scope])];
  const channels = (await db.locales.listChannels(workspace)).filter(
    channel => channel.catalog_code === code
  );
  const locales = localesAnywhere(access, 'data.view');
  const [types, attributes, reaches, values, completeness] = await Promise.all([
    db.catalogs.countByType(workspace, within),
    db.attributes.listAttributes(workspace, false),
    viewableAttributesAnywhere(db, access, workspace),
    countValues(db, access, workspace, code),
    db.completeness.catalogReadiness(
      workspace,
      channels.map(channel => channel.code),
      within
    )
  ]);
  return {
    types,
    attributes: attributes
      .filter(attribute => attribute.scopable && reaches(attribute.id))
      .map(({ id }) => ({ attribute_id: id, ...(values.get(id) ?? { records: 0, defaulted: 0 }) })),
    completeness: completeness.filter(row => isViewable(locales, row.locale))
  };
};
