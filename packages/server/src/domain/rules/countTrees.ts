import type { Access } from '@hyllahq/api-types/permissions';
import { setImmediate } from 'node:timers/promises';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { visibleTo } from '../workspace/recordAccess';
import type { RuleDb } from './db/rulesDatabase';

/** How long one answer may take before it leaves the rest to the next */
export const BUDGET_MS = 2000;

/** How many records are tried in one transaction, which other writes wait for */
const BATCH = 25;

/** The records by the root of their variant tree, in the order of the ids of the roots. */
const treesOf = (records: readonly EntityDb[]) => {
  const parents = new Map(records.map(({ id, parent_id }) => [id, parent_id]));
  const roots = new Map<string, string>();
  const rootOf = (id: string) => {
    const path = new Set<string>();
    let at = id;
    while (!roots.has(at) && !path.has(at)) {
      path.add(at);
      const parent = parents.get(at);
      if (parent == null || !parents.has(parent)) break;
      at = parent;
    }
    const root = roots.get(at) ?? at;
    for (const one of path) roots.set(one, root);
    return root;
  };
  return [...Map.groupBy(records, ({ id }) => rootOf(id))]
    .map(([root, members]) => ({ root, members }))
    .toSorted((a, b) => (a.root < b.root ? -1 : 1));
};

/** The records of the type of a rule, with the ids of those to count: visible and not archived. */
export const recordsToCount = async (db: DatabaseAdapter, access: Access, rule: RuleDb) => {
  const all = await db.entities.listEntities(rule.workspace_id, {
    entity_type_id: rule.entity_type_id
  });
  const visible = await visibleTo(
    db,
    access,
    all.filter(({ status }) => status !== 'archived')
  );
  return { all, counted: new Set(visible.map(({ id }) => id)) };
};

/**
 * Gives whole variant trees to `count`, a batch at a time, from the one after `after` for as long
 * as the budget allows. Trees without a record that may matter are only counted as done.
 */
export const countTrees = async (
  { all, counted }: Awaited<ReturnType<typeof recordsToCount>>,
  { after, budgetMs }: { after: string | undefined; budgetMs: number },
  mayMatter: (record: EntityDb) => boolean,
  count: (records: EntityDb[]) => Promise<void>
) => {
  const started = performance.now();
  const left = treesOf(all).filter(
    ({ root, members }) =>
      (after === undefined || root > after) && members.some(({ id }) => counted.has(id))
  );
  let done = 0;
  let index = 0;
  do {
    const batch: EntityDb[] = [];
    while (index < left.length && batch.length < BATCH) {
      const { members } = left[index++]!;
      done += members.filter(({ id }) => counted.has(id)).length;
      if (members.some(mayMatter)) batch.push(...members);
    }
    if (batch.length > 0) await count(batch);
    // SQLite answers at once, so other requests only get their turn when they are given it
    await setImmediate();
  } while (index < left.length && performance.now() - started < budgetMs);
  return { done, next: index < left.length ? left[index - 1]!.root : null };
};
