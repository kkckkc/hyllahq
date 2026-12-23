import { setImmediate } from 'node:timers/promises';
import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import { catalogReach } from '../entities/searchReach';
import type { DatabaseAdapter } from '../../db/database';
import { resolveSelection } from '../bulkActions/selection';
import type { EntityDb } from '../entities/db/entitiesDatabase';

/** The entities of a workspace, each read once. */
const createReader = (db: DatabaseAdapter, workspace: string) => {
  const known = new Map<string, EntityDb>();
  const remember = (entities: readonly EntityDb[]) => {
    for (const entity of entities) known.set(entity.id, entity);
  };
  /** The entity followed by its ancestors; null when it is gone. */
  const chain = async (id: string) => {
    const result: EntityDb[] = [];
    let next: string | null = id;
    while (next !== null) {
      const entity: EntityDb | null =
        known.get(next) ?? (await db.entities.getEntity(workspace, next));
      if (entity === null) return null;
      known.set(entity.id, entity);
      result.push(entity);
      next = entity.parent_id;
    }
    return result;
  };
  return { known, remember, chain };
};

export type EntityReader = ReturnType<typeof createReader>;

/** The records a selection names. Those named by id that are gone are no longer selected. */
const selectedIds = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  selection: BulkSelection
) => {
  if (selection.ids === undefined) return resolveSelection(db, access, workspace, selection);
  const left = (await db.entities.getEntities(workspace, selection.ids)).filter(
    entity => entity.entity_type_id === selection.entity_type_id
  );
  return left.length === 0
    ? []
    : resolveSelection(db, access, workspace, { ...selection, ids: left.map(({ id }) => id) });
};

/**
 * The records of the selections: those that are active, as everything above them is, with what is
 * below them and the ancestors of a variant. What is held back takes everything below it along.
 * A filter that matches nothing is refused, as it would withdraw every record by mistake. `matched`
 * has the records that are named or match, active or not.
 */
export const publishedRecords = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  selections: readonly BulkSelection[],
  excluded: ReadonlySet<string>,
  signal?: AbortSignal
) => {
  const reader = createReader(db, workspace);
  const records = new Map<string, EntityDb>();
  const matched = new Set<string>();
  for (const selection of selections) {
    const chosen = new Set(await selectedIds(db, access, workspace, selection));
    if (chosen.size === 0) continue;
    for (const id of chosen) matched.add(id);
    const roots = new Set<string>();
    for (const [index, id] of [...chosen].entries()) {
      // Lets SQLite's worker service its heartbeats during otherwise synchronous reads
      if (index % 100 === 0) await setImmediate();
      const chain = await reader.chain(id);
      if (chain) roots.add(chain.at(-1)!.id);
    }
    const tree = await db.entities.listEntities(workspace, {
      entity_type_id: selection.entity_type_id,
      root_ids: [...roots],
      ...catalogReach(access)
    });
    reader.remember(tree);
    for (const [index, entity] of tree.entries()) {
      if (index % 100 === 0) await setImmediate();
      signal?.throwIfAborted();
      const chain = (await reader.chain(entity.id))!;
      if (
        chain.some(({ id }) => chosen.has(id)) &&
        chain.every(({ id, status }) => status === 'active' && !excluded.has(id))
      ) {
        for (const member of chain) records.set(member.id, member);
      }
    }
  }
  return { records, matched, reader };
};
