import { effectivePolicy } from '@hyllahq/api-types/attributeOwnership';
import { type Access, authorize } from '@hyllahq/api-types/permissions';
import {
  RECORD_PARTS,
  type RecordItem,
  type RecordMatch,
  type RecordPart
} from '@hyllahq/api-types/recordsContract';
import type { DatabaseAdapter } from '../../db/database';
import { policiesByAttribute } from '../attributes/attributePolicy';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { toEntity } from '../entities/entitiesOrpc';
import { effectiveAttributeIds } from '../entities/familyRules';
import { ownValues } from '../values/ownValues';
import { toApi } from '../values/valuesOrpc';
import {
  type AttributeReach,
  isViewable,
  viewableAttributes,
  viewableLocales,
  visibleTo
} from '../workspace/recordAccess';

export type ReadOptions = {
  /** What to read besides the system fields; all of it when left out */
  include?: readonly RecordPart[] | undefined;
  /** Only values at these locales, and locale-independent ones; all when left out */
  locales?: readonly string[] | undefined;
};

/** The attributes each family allows: its type's base groups and its own groups. */
const familyAttributes = async (db: DatabaseAdapter, workspace: string) => {
  const [typeLinks, familyLinks, memberships] = await Promise.all([
    db.entities.listEntityTypeGroups(workspace),
    db.entities.listFamilyGroups(workspace),
    db.attributes.listMemberships(workspace)
  ]);
  const groupsOf = (links: { owner_id: string; group_id: string }[], id: string) =>
    links.filter(link => link.owner_id === id).map(link => link.group_id);
  const byFamily = new Map<string, Set<string>>();
  return (entity: EntityDb) => {
    let allowed = byFamily.get(entity.family_id);
    if (allowed === undefined) {
      allowed = new Set(
        effectiveAttributeIds(
          groupsOf(typeLinks, entity.entity_type_id),
          groupsOf(familyLinks, entity.family_id),
          memberships
        )
      );
      byFamily.set(entity.family_id, allowed);
    }
    return allowed;
  };
};

/** What the reader may see of each record's values: everything, or per record when limited. */
const valueReach = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  entities: readonly EntityDb[]
) => {
  const reach = new Map<string, { locales: 'all' | string[]; attributes: AttributeReach }>();
  if (authorize(access, 'data.view')) {
    return () => ({ locales: 'all' as const, attributes: () => true });
  }
  for (const entity of entities) {
    reach.set(entity.id, {
      locales: await viewableLocales(db, access, workspace, entity.id),
      attributes: await viewableAttributes(db, access, workspace, entity.id)
    });
  }
  return (id: string) => reach.get(id)!;
};

/**
 * The records as bulk reads return them, in the order given: system fields, identifiers,
 * catalogs and the value that wins at each address the record sets itself. Values the reader may
 * not see, and dormant values of attributes outside the family, are left out. The entities must be
 * ones the reader can see.
 */
export const readRecords = async (
  db: DatabaseAdapter,
  workspace: string,
  access: Access,
  entities: readonly EntityDb[],
  options: ReadOptions = {}
): Promise<RecordItem[]> => {
  const include = new Set(options.include ?? RECORD_PARTS);
  const ids = entities.map(entity => entity.id);
  if (ids.length === 0) return [];

  const identifiers = include.has('identifiers')
    ? Map.groupBy(
        await db.externalIdentifiers.listForEntities(workspace, ids),
        identifier => identifier.entity_id
      )
    : null;
  const catalogs = include.has('catalogs')
    ? Map.groupBy(await db.catalogs.listForEntities(workspace, ids), row => row.entity_id)
    : null;

  let values: Map<string, NonNullable<RecordItem['values']>> | null = null;
  if (include.has('values')) {
    const policies = await policiesByAttribute(db, workspace);
    const sourcesOf = (attributeId: string) =>
      (policies.get(attributeId) ?? effectivePolicy(null, [])).sources;
    const own = Map.groupBy(
      ownValues(await db.values.listCandidates(workspace, ids), sourcesOf),
      candidate => candidate.entity_id
    );
    const allowedOf = await familyAttributes(db, workspace);
    const reachOf = await valueReach(db, access, workspace, entities);
    const asked = options.locales;
    values = new Map(
      entities.map(entity => {
        const allowed = allowedOf(entity);
        const reach = reachOf(entity.id);
        return [
          entity.id,
          (own.get(entity.id) ?? [])
            .filter(
              candidate =>
                allowed.has(candidate.attribute_id) &&
                reach.attributes(candidate.attribute_id) &&
                isViewable(reach.locales, candidate.locale) &&
                (asked === undefined || candidate.locale === '' || asked.includes(candidate.locale))
            )
            .map(candidate => ({
              attribute_id: candidate.attribute_id,
              locale: toApi(candidate.locale),
              channel: toApi(candidate.channel),
              value: candidate.value,
              source: candidate.source
            }))
        ];
      })
    );
  }

  return entities.map(entity => ({
    ...toEntity(entity),
    ...(identifiers === null
      ? {}
      : {
          identifiers: (identifiers.get(entity.id) ?? []).map(({ system, id }) => ({ system, id }))
        }),
    ...(catalogs === null
      ? {}
      : {
          catalogs: (catalogs.get(entity.id) ?? []).map(row => row.catalog_code)
        }),
    ...(values === null ? {} : { values: values.get(entity.id) ?? [] })
  }));
};

/** Finds the record a match names, or null; whether the reader may see it is checked after. */
export const findRecord = async (
  db: DatabaseAdapter,
  workspace: string,
  match: RecordMatch
): Promise<EntityDb | null> => {
  const id =
    'id' in match
      ? match.id
      : await db.externalIdentifiers.findEntityId(
          workspace,
          match.identifier.system,
          match.identifier.id
        );
  return id === null ? null : db.entities.getEntity(workspace, id);
};

/** The records the matches name that the reader can see, in order; the rest are missing. */
export const lookupRecords = async (
  db: DatabaseAdapter,
  workspace: string,
  access: Access,
  matches: readonly RecordMatch[]
) => {
  const found: EntityDb[] = [];
  const missing: RecordMatch[] = [];
  for (const match of matches) {
    const entity = await findRecord(db, workspace, match);
    const visible = entity === null ? [] : await visibleTo(db, access, [entity]);
    if (visible.length === 0) missing.push(match);
    // The same record asked for twice is returned once
    else if (!found.some(other => other.id === entity!.id)) found.push(entity!);
  }
  return { found, missing };
};
