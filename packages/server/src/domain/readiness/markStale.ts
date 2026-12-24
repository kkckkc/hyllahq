import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { HistoryKind } from '../history/db/historyDatabase';
import type { ValueScope } from '../values/valueScope';
import type { ReadinessSelector } from './db/readinessDatabase';

/** Queues the products of the records to be evaluated again; all of the workspace without a list. */
export const markReadinessStale = async (
  db: DatabaseAdapter,
  workspaceId: string,
  selector: ReadinessSelector = {}
) => {
  if (selector.entityIds?.length === 0) return;
  await db.readiness.markStale(workspaceId, selector, randomUUID(), new Date());
};

/** The bundles and kits that hold the record or one below it, which an archived one keeps back. */
const holdersOf = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const types = new Set(
    (await db.relations.listTypes(workspaceId)).filter(type => type.acyclic).map(type => type.code)
  );
  if (types.size === 0) return [];
  const holders = new Set<string>();
  // A set also visits what is added to it while it is iterated
  const below = new Set([entityId]);
  for (const id of below) {
    for (const child of await db.entities.listEntities(workspaceId, { parent_id: id })) {
      below.add(child.id);
    }
    for (const relation of await db.relations.listForEntity(workspaceId, id)) {
      if (relation.target_entity_id === id && types.has(relation.type_code)) {
        holders.add(relation.source_entity_id);
      }
    }
  }
  return [...holders];
};

/** What a version holds that readiness depends on; values and assets are marked as they rescore. */
const MARKING_KINDS: ReadonlySet<HistoryKind> = new Set<HistoryKind>([
  'field',
  'catalog',
  'category',
  'relation'
]);

/**
 * Marks what changes to records concern: the records, the trees a variant moved between, and for
 * one that is archived, brought back or moved also the bundles and kits that hold it.
 */
export const markChangesStale = async (
  db: DatabaseAdapter,
  workspaceId: string,
  changes: readonly {
    entity_id: string;
    kind: HistoryKind;
    target_key: string;
    old_value: unknown;
  }[]
) => {
  const ids = new Set<string>();
  for (const { entity_id, kind, target_key, old_value } of changes) {
    if (!MARKING_KINDS.has(kind)) continue;
    ids.add(entity_id);
    if (kind !== 'field' || old_value === null) continue;
    if (target_key === 'parent_id') ids.add(old_value as string);
    if (target_key === 'parent_id' || target_key === 'status') {
      for (const holder of await holdersOf(db, workspaceId, entity_id)) ids.add(holder);
    }
  }
  await markReadinessStale(db, workspaceId, { entityIds: [...ids] });
};

/** Marks the records that hold one of the values of an attribute that must be unique. */
export const markSameValueStale = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: { id: string; config: unknown },
  scope: ValueScope,
  values: readonly unknown[]
) => {
  if ((attribute.config as { unique?: boolean } | null)?.unique !== true) return;
  const { locale, catalog, channel } = scope;
  const ids = new Set<string>();
  for (const value of values) {
    for (const id of await db.values.listEntityIdsWithValue(
      workspaceId,
      attribute.id,
      { locale, catalog, channel },
      value
    )) {
      ids.add(id);
    }
  }
  await markReadinessStale(db, workspaceId, { entityIds: [...ids] });
};

/** Marks the others a record concerns before it is deleted, when they can still be found. */
export const markBeforeDelete = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string
) => {
  await markReadinessStale(db, workspaceId, {
    entityIds: [entityId, ...(await holdersOf(db, workspaceId, entityId))]
  });
  for (const candidate of await db.values.listCandidates(workspaceId, [entityId])) {
    const attribute = await db.attributes.getAttribute(workspaceId, candidate.attribute_id);
    if (attribute && candidate.state === 'active') {
      await markSameValueStale(db, workspaceId, attribute, candidate, [candidate.value]);
    }
  }
};
