import {
  type Access,
  attributeGroupsAnywhere,
  authorize,
  type Capability,
  isAttributeReached,
  localesOf,
  type Resource,
  scopeOf
} from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { ValueScope } from '../values/valueScope';

/** The root of a variant tree. */
export const rootOf = async (db: DatabaseAdapter, entity: EntityDb): Promise<EntityDb> => {
  let current = entity;
  while (current.parent_id !== null) {
    const parent = await db.entities.getEntity(entity.workspace_id, current.parent_id);
    if (parent === null) break;
    current = parent;
  }
  return current;
};

/** The effective catalogs a record is in; null if there is no such record. */
export const recordCatalogs = async (
  db: DatabaseAdapter,
  workspace: string,
  id: string
): Promise<string[] | null> => {
  const entity = await db.entities.getEntity(workspace, id);
  if (entity === null) return null;
  return (await db.catalogs.listEffectiveForEntities(workspace, [id])).map(row => row.catalog_code);
};

export type RecordRight = 'allowed' | 'denied' | 'missing';

/** What a check is about when it is about a value: where it applies and the groups of its attribute. */
export type ValueRef = ValueScope & { attributeGroups: readonly string[] };

/** The value as the permission check takes it: a channel's value belongs to the channel's catalog. */
const toResource = async (
  db: DatabaseAdapter,
  workspace: string,
  { locale, catalog, channel, attributeGroups }: ValueRef
): Promise<Omit<Resource, 'catalogs'>> => ({
  locale,
  attributeGroups,
  valueCatalog:
    channel === ''
      ? catalog
      : ((await db.locales.getChannel(workspace, channel))?.catalog_code ?? '')
});

/**
 * Whether the user holds the capability for the record. A user who holds it for the whole
 * workspace is allowed without a look at the record; others are held to its catalogs and, for
 * a value, its locale and catalog (`''` for neither) and the groups of its attribute.
 */
export const rightOnRecord = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string,
  capability: Capability,
  value?: ValueRef
): Promise<RecordRight> => {
  if (authorize(access, capability)) return 'allowed';
  const catalogs = await recordCatalogs(db, workspace, id);
  if (catalogs === null) return 'missing';
  const about = value === undefined ? {} : await toResource(db, workspace, value);
  return authorize(access, capability, { catalogs, ...about }) ? 'allowed' : 'denied';
};

/** The ids of the groups each attribute is in; an attribute in no group is not listed. */
export const groupsByAttribute = async (db: DatabaseAdapter, workspace: string) => {
  const groups = new Map<string, string[]>();
  for (const membership of await db.attributes.listMemberships(workspace)) {
    const held = groups.get(membership.attribute_id) ?? [];
    held.push(membership.group_id);
    groups.set(membership.attribute_id, held);
  }
  return groups;
};

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Entity not found' });

/**
 * Refuses the user a record they have no right to: with 404 when they cannot even see it, so ids
 * cannot be probed, and with 403 when they can see it but not change it. A record that does not
 * exist is left to the caller unless `missingIsNotFound`. For a value, `value` names its scope and
 * the groups of its attribute; one out of reach of a user who can see the record is refused with
 * 403, whichever the capability.
 */
export const requireRecordRight = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string,
  capability: Capability,
  missingIsNotFound = false,
  value?: ValueRef
) => {
  const right = await rightOnRecord(db, access, workspace, id, capability, value);
  if (right === 'allowed') return;
  if (right === 'missing') {
    if (missingIsNotFound) throw notFound();
    return;
  }
  // What cannot be seen is not found; what can be seen but not changed is forbidden
  const seen = (await rightOnRecord(db, access, workspace, id, 'data.view')) === 'allowed';
  if (!seen) throw notFound();
  // Which part of the value is out of reach: its catalog, the attribute, or else the locale
  const catalogs = (await recordCatalogs(db, workspace, id)) ?? [];
  const reached = (part: Omit<Resource, 'catalogs'>) =>
    authorize(access, capability, { catalogs, ...part });
  const { locale, attributeGroups } = value ?? {};
  const catalogOut =
    locale !== undefined && attributeGroups !== undefined && reached({ locale, attributeGroups });
  const attributeOut = attributeGroups !== undefined && !reached({ attributeGroups });
  if (capability === 'data.view') {
    if (attributeOut) {
      throw new ORPCError('FORBIDDEN', {
        message: 'You do not have access to this attribute'
      });
    }
    if (value?.locale !== undefined && value.locale !== '') {
      throw new ORPCError('FORBIDDEN', {
        message: 'You do not have access to this locale'
      });
    }
    throw notFound();
  }
  if (catalogOut) {
    throw new ORPCError('FORBIDDEN', {
      message:
        'You can only change the values of your own catalogs, not shared values or those of other catalogs'
    });
  }
  throw new ORPCError('FORBIDDEN', {
    message: attributeOut
      ? 'You do not have access to change this attribute'
      : value === undefined
        ? 'You do not have access to change this record'
        : 'You do not have access to change values at this locale'
  });
};

/** The catalogs a user's reach is limited to, or 'all'; what lists are filtered by. */
export const reachOf = (access: Access, capability: Capability) => scopeOf(access, capability);

/** The entities the user may see: all of them unless their access is limited to catalogs. */
export const visibleTo = async (
  db: DatabaseAdapter,
  access: Access,
  entities: EntityDb[]
): Promise<EntityDb[]> => {
  if (authorize(access, 'data.view')) return entities;
  if (entities.length === 0) return [];
  const rows = await db.catalogs.listEffectiveForEntities(
    entities[0]!.workspace_id,
    entities.map(entity => entity.id)
  );
  const memberships = Map.groupBy(rows, row => row.entity_id);
  return entities.filter(entity =>
    authorize(access, 'data.view', {
      catalogs: (memberships.get(entity.id) ?? []).map(row => row.catalog_code)
    })
  );
};

/** The locales at which the user can read the record's values, or 'all'. */
export const viewableLocales = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
): Promise<'all' | string[]> => {
  if (authorize(access, 'data.view')) return 'all';
  const catalogs = (await recordCatalogs(db, workspace, id)) ?? [];
  return localesOf(access, 'data.view', { catalogs });
};

/** As `viewableLocales`, for many records at once. */
export const viewableLocalesOf = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  ids: readonly string[]
): Promise<Map<string, 'all' | string[]>> => {
  if (authorize(access, 'data.view')) return new Map(ids.map(id => [id, 'all']));
  const memberships = Map.groupBy(
    await db.catalogs.listEffectiveForEntities(workspace, [...ids]),
    row => row.entity_id
  );
  return new Map(
    ids.map(id => {
      const catalogs = (memberships.get(id) ?? []).map(row => row.catalog_code);
      return [id, localesOf(access, 'data.view', { catalogs })];
    })
  );
};

/** Whether a value at the locale (`''` when it has none) is within what the user can read. */
export const isViewable = (reach: 'all' | string[], locale: string) =>
  locale === '' || reach === 'all' || reach.includes(locale);

/** Whether the value of an attribute at a locale (`''` when it has none) can be read. */
export type ValueReach = (attributeId: string, locale: string) => boolean;

/** Whether the value of an attribute can be read at some locale; see `viewableAttributesAnywhere`. */
export type AttributeReach = (attributeId: string) => boolean;

/**
 * Which values the user can read, per record. One grant has to cover the record's catalogs, the
 * locale and the attribute's groups together, so the parts of different grants never add up.
 */
export const valueReachOf = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string
): Promise<(id: string) => Promise<ValueReach>> => {
  if (authorize(access, 'data.view')) return async () => () => true;
  const groups = await groupsByAttribute(db, workspace);
  return async id => {
    const catalogs = (await recordCatalogs(db, workspace, id)) ?? [];
    return (attributeId, locale) =>
      authorize(access, 'data.view', {
        catalogs,
        locale,
        attributeGroups: groups.get(attributeId) ?? []
      });
  };
};

/** Which values of the record the user can read; see `valueReachOf`. */
export const viewableValues = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
): Promise<ValueReach> => (await valueReachOf(db, access, workspace))(id);

/** `valueReachOf` for a set of records whose reaches are then needed without waiting. */
export const valueReachesOf = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  ids: readonly string[]
): Promise<(id: string) => ValueReach> => {
  const load = await valueReachOf(db, access, workspace);
  const reaches = new Map<string, ValueReach>();
  for (const id of new Set(ids)) reaches.set(id, await load(id));
  return id => reaches.get(id) ?? (() => false);
};

/** Which attributes the user can read the values of for some record; for lists and searches. */
export const viewableAttributesAnywhere = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string
): Promise<AttributeReach> => {
  const reach = attributeGroupsAnywhere(access, 'data.view');
  if (reach === 'all') return () => true;
  const groups = await groupsByAttribute(db, workspace);
  // An attribute in no group can be read by anyone who can read the record
  return attributeId => {
    const held = groups.get(attributeId) ?? [];
    return held.length === 0 || isAttributeReached(reach, held);
  };
};
