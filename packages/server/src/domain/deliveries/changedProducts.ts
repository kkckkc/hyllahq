import type { DatabaseAdapter } from '../../db/database';

/** How many change sets are read at a time. */
const CHANGE_SETS = 200;

/** What is in the audit log and changes nothing of what any record is exported as. */
const NOT_EXPORTED: ReadonlySet<string> = new Set([
  'delivery_target',
  'live_delivery',
  'workspace_publication',
  'recurring_definition',
  'import_source',
  'glossary_term'
]);

/** The product each record is in now, by the id of the record; records that are gone have none. */
export const rootsById = async (
  db: DatabaseAdapter,
  workspaceId: string,
  ids: Iterable<string>
): Promise<Map<string, string>> => {
  const asked = [...new Set(ids)];
  const parents = new Map<string, string | null>();
  let level = asked;
  while (level.length > 0) {
    const next = new Set<string>();
    for (const { id, parent_id } of await db.entities.getEntities(workspaceId, level)) {
      parents.set(id, parent_id);
      if (parent_id !== null) next.add(parent_id);
    }
    level = [...next].filter(id => !parents.has(id));
  }
  const rootOf = (id: string): string | undefined => {
    const parent = parents.get(id);
    return parent === null ? id : parent === undefined ? undefined : rootOf(parent);
  };
  return new Map(
    asked.flatMap(id => {
      const root = rootOf(id);
      return root === undefined ? [] : [[id, root] as const];
    })
  );
};

/** The products the records are in now. */
export const rootsOf = async (db: DatabaseAdapter, workspaceId: string, ids: Iterable<string>) => [
  ...new Set((await rootsById(db, workspaceId, ids)).values())
];

/**
 * The products that changed after the position, up to the head, or undefined when any may have: a
 * change of an attribute, the channel or a locale can change what every record is exported as.
 */
export const changedRoots = async (
  db: DatabaseAdapter,
  workspaceId: string,
  after: number,
  head: number,
  signal: AbortSignal
) => {
  const ids = new Set<string>();
  for (let position = after; position < head; ) {
    signal.throwIfAborted();
    const sets = await db.events.listChangeSetsAfter(workspaceId, position, CHANGE_SETS);
    if (sets.length === 0) break;
    for (const set of sets) {
      for (const change of set.entity_changes) ids.add(change.entity_id);
      for (const event of set.audit_events) {
        if (NOT_EXPORTED.has(event.target_kind)) continue;
        if (event.target_kind !== 'entity') return undefined;
        ids.add(event.target_id);
      }
    }
    position = sets.at(-1)!.sequence;
  }
  return rootsOf(db, workspaceId, ids);
};
