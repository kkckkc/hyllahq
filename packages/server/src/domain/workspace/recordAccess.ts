import {
  type Access,
  authorize,
  type Capability,
  localesOf,
  scopeOf
} from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';

/** A variant is in the catalogs of the root of its tree. */
export const rootOf = async (db: DatabaseAdapter, entity: EntityDb): Promise<EntityDb> => {
  let current = entity;
  while (current.parent_id !== null) {
    const parent = await db.entities.getEntity(entity.workspace_id, current.parent_id);
    if (parent === null) break;
    current = parent;
  }
  return current;
};

/** The catalogs a record is in, which are those of its root; null if there is no such record. */
export const recordCatalogs = async (
  db: DatabaseAdapter,
  workspace: string,
  id: string
): Promise<string[] | null> => {
  const entity = await db.entities.getEntity(workspace, id);
  if (entity === null) return null;
  const root = await rootOf(db, entity);
  return (await db.catalogs.listForEntity(workspace, root.id)).map(catalog => catalog.code);
};

export type RecordRight = 'allowed' | 'denied' | 'missing';

/**
 * Whether the user holds the capability for the record. A user who holds it for the whole
 * workspace is allowed without a look at the record; others are held to its catalogs and, for
 * a value, its locale (`''` for a locale-independent value).
 */
export const rightOnRecord = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string,
  capability: Capability,
  locale?: string
): Promise<RecordRight> => {
  if (authorize(access, capability)) return 'allowed';
  const catalogs = await recordCatalogs(db, workspace, id);
  if (catalogs === null) return 'missing';
  return authorize(access, capability, { catalogs, ...(locale === undefined ? {} : { locale }) })
    ? 'allowed'
    : 'denied';
};

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Entity not found' });

/**
 * Refuses the user a record they have no right to: with 404 when they cannot even see it, so ids
 * cannot be probed, and with 403 when they can see it but not change it. A record that does not
 * exist is left to the caller unless `missingIsNotFound`. For a value, `locale` is its locale; one
 * out of reach of a user who can see the record is refused with 403, whichever the capability.
 */
export const requireRecordRight = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string,
  capability: Capability,
  missingIsNotFound = false,
  locale?: string
) => {
  const right = await rightOnRecord(db, access, workspace, id, capability, locale);
  if (right === 'allowed') return;
  if (right === 'missing') {
    if (missingIsNotFound) throw notFound();
    return;
  }
  // What cannot be seen is not found; what can be seen but not changed is forbidden
  const seen = (await rightOnRecord(db, access, workspace, id, 'data.view')) === 'allowed';
  if (!seen) throw notFound();
  if (locale !== undefined && locale !== '' && capability === 'data.view') {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }
  if (capability === 'data.view') throw notFound();
  throw new ORPCError('FORBIDDEN', {
    message:
      locale === undefined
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
  const byRoot = new Map<string, boolean>();
  const visible: EntityDb[] = [];
  for (const entity of entities) {
    const root = await rootOf(db, entity);
    let allowed = byRoot.get(root.id);
    if (allowed === undefined) {
      const catalogs = (await db.catalogs.listForEntity(entity.workspace_id, root.id)).map(
        catalog => catalog.code
      );
      allowed = authorize(access, 'data.view', { catalogs });
      byRoot.set(root.id, allowed);
    }
    if (allowed) visible.push(entity);
  }
  return visible;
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

/** Whether a value at the locale (`''` when it has none) is within what the user can read. */
export const isViewable = (reach: 'all' | string[], locale: string) =>
  locale === '' || reach === 'all' || reach.includes(locale);
