import type { ChangeListProblem, TaxonomyRef } from '@hyllahq/api-types/taxonomiesContract';
import { ORPCError } from '@orpc/server';
import { isBlankRecord, unprotectField } from '../../transfers/csv';
import type { CategoryDb, TaxonomyChangeDb, TaxonomyUpdateDb } from '../db/categoriesDatabase';
import { changeOf } from './diffTaxonomy';
import { indexTaxonomy } from './taxonomyIndex';

const COLUMNS = ['old_id', 'new_id'] as const;

/** One row of a change list; a cell can hold several new ids. */
export type ChangeListRow = { row: number; oldId: string; newIds: string[] };

/** The rows of a change list, by the channel's own ids. The first record names the columns. */
export const readChangeList = (records: string[][]): ChangeListRow[] => {
  const [header = [], ...rest] = records;
  const names = header.map(name => name.trim().toLowerCase());
  const missing = COLUMNS.filter(column => !names.includes(column));
  if (missing.length > 0) {
    throw new ORPCError('BAD_REQUEST', {
      message: `The file has no column '${missing.join("', '")}'`
    });
  }
  const [oldAt, newAt] = COLUMNS.map(column => names.indexOf(column)) as [number, number];
  const cell = (record: string[], at: number) => unprotectField((record[at] ?? '').trim());
  return rest.flatMap((record, index) =>
    isBlankRecord(record)
      ? []
      : [
          {
            // A spreadsheet counts the header as the first row
            row: index + 2,
            oldId: cell(record, oldAt),
            newIds: cell(record, newAt)
              .split(/[|;,]/)
              .map(id => id.trim())
              .filter(id => id !== '')
          }
        ]
  );
};

/** The categories a new version removed and added, from what was inferred when it was imported. */
const turnover = (update: TaxonomyUpdateDb, categories: Map<string, CategoryDb>) => {
  const removed = new Map<string, TaxonomyRef>();
  const added = new Map<string, TaxonomyRef>();
  for (const { kind, before, after } of update.changes) {
    if (kind === 'renamed' || kind === 'moved') continue;
    const from = new Set(before.map(ref => ref.id));
    const to = new Set(after.map(ref => ref.id));
    for (const ref of before) if (!to.has(ref.id)) removed.set(ref.id, ref);
    for (const ref of after) {
      if (from.has(ref.id)) continue;
      // What was merged may have gone into a category that already existed
      const isNew =
        kind !== 'merged' ||
        categories.get(ref.id)?.created_at.getTime() === update.created_at.getTime();
      if (isNew) added.set(ref.id, ref);
    }
  }
  return { removed, added };
};

/** The ids in the version an update came from and in the one it brought. */
const versionsOf = (
  update: TaxonomyUpdateDb,
  /** All updates of the tree, oldest first. */
  updates: TaxonomyUpdateDb[],
  categories: Map<string, CategoryDb>
) => {
  // The tree holds the newest version: undo the updates after this one, then this one
  let before = new Set(
    [...categories.values()].filter(c => c.retired_at === null).map(category => category.id)
  );
  let after = before;
  const from = updates.findIndex(({ id }) => id === update.id);
  for (const undone of updates.slice(from).reverse()) {
    after = before;
    const { removed, added } = turnover(undone, categories);
    before = new Set([...[...after].filter(id => !added.has(id)), ...removed.keys()]);
  }
  return { before, after };
};

/** What the matched rows state: every old category is in at most one change. */
const statedChanges = (
  targets: Map<string, Set<string>>,
  existed: Set<string>,
  oldRef: (id: string) => TaxonomyRef,
  newRef: (id: string) => TaxonomyRef
) => {
  const changes: TaxonomyChangeDb[] = [];
  const sourcesOf = new Map<string, string[]>();
  for (const [source, to] of targets) {
    if (to.size > 1) {
      changes.push({ ...changeOf('split', [oldRef(source)], [...to].map(newRef)), exact: true });
      continue;
    }
    const [target] = to;
    if (target === source) continue;
    const sources = sourcesOf.get(target!);
    if (sources) sources.push(source);
    else sourcesOf.set(target!, [source]);
  }
  for (const [target, sources] of sourcesOf) {
    const kind = sources.length > 1 || existed.has(target) ? 'merged' : 'replaced';
    changes.push({ ...changeOf(kind, sources.map(oldRef), [newRef(target)]), exact: true });
  }
  return changes;
};

/** The inferred changes that are left once a list has told what became of some categories. */
const remainingChanges = (
  update: TaxonomyUpdateDb,
  stated: TaxonomyChangeDb[],
  covered: { has: (id: string) => boolean },
  { removed, added }: ReturnType<typeof turnover>
) => {
  const claimed = new Set(stated.flatMap(change => change.after.map(ref => ref.id)));
  const likely = update.changes.flatMap(({ kind, before, after }) => {
    if (kind === 'split') {
      const source = before[0]!;
      const to = after.filter(ref => ref.id === source.id || !claimed.has(ref.id));
      const parts = to.filter(ref => ref.id !== source.id).length;
      return covered.has(source.id) || parts < 2 ? [] : [changeOf(kind, before, to)];
    }
    if (kind === 'merged') {
      const from = before.filter(ref => !covered.has(ref.id));
      return from.length < 2 ? [] : [changeOf(kind, from, after)];
    }
    return [];
  });
  const from = new Set(likely.flatMap(change => change.before.map(ref => ref.id)));
  const to = new Set([...claimed, ...likely.flatMap(change => change.after.map(ref => ref.id))]);
  return [
    ...likely,
    ...[...removed.values()]
      .filter(ref => !covered.has(ref.id) && !from.has(ref.id))
      .map(ref => changeOf('removed', [ref], [])),
    ...update.changes.filter(({ kind }) => kind === 'renamed' || kind === 'moved'),
    ...[...added.values()].filter(ref => !to.has(ref.id)).map(ref => changeOf('added', [], [ref]))
  ];
};

/**
 * The changes of an update as a change list tells them, and the rows that do not match its
 * versions. A category with such a row stays as inferred: the rest of its rows may be only a part
 * of what became of it.
 */
export const matchChangeList = (
  rows: ChangeListRow[],
  update: TaxonomyUpdateDb,
  /** All updates of the tree, oldest first. */
  updates: TaxonomyUpdateDb[],
  /** All categories of the tree, the retired ones included. */
  categories: CategoryDb[]
): { changes: TaxonomyChangeDb[]; problems: ChangeListProblem[] } => {
  const byId = new Map(categories.map(category => [category.id, category]));
  const byExternal = new Map(categories.map(category => [category.external_id!, category.id]));
  const { before, after } = versionsOf(update, updates, byId);

  const problems: ChangeListProblem[] = [];
  const targets = new Map<string, Set<string>>();
  const unsure = new Set<string>();
  for (const { row, oldId, newIds } of rows) {
    const problem = (reason: ChangeListProblem['reason'], newId = newIds.join(', ')) =>
      problems.push({ row, old_id: oldId, new_id: newId, reason });
    const source = byExternal.get(oldId);
    const known = source !== undefined && before.has(source);
    if (oldId === '' || newIds.length === 0) problem('missing_id');
    else if (!known) problem('unknown_old_id');
    if (!known) continue;
    if (newIds.length === 0) unsure.add(source);
    const to = targets.get(source) ?? new Set();
    targets.set(source, to);
    for (const newId of newIds) {
      const target = byExternal.get(newId);
      if (target !== undefined && after.has(target)) to.add(target);
      else {
        problem('unknown_new_id', newId);
        unsure.add(source);
      }
    }
  }
  for (const id of unsure) targets.delete(id);

  // Paths as they were in each version where the update holds them, else as they are now
  const index = indexTaxonomy(
    categories.map(category => ({
      id: category.id,
      externalId: category.external_id!,
      parentId: category.parent_id,
      label: category.label
    }))
  );
  const refIn = (side: 'before' | 'after') => {
    const refs = new Map(
      update.changes.flatMap(change => change[side].map(ref => [ref.id, ref] as const))
    );
    return (id: string): TaxonomyRef => {
      const category = index.byId.get(id)!;
      return refs.get(id) ?? { id, external_id: category.externalId, path: index.pathOf(category) };
    };
  };
  const stated = statedChanges(targets, before, refIn('before'), refIn('after'));
  return {
    changes: [...stated, ...remainingChanges(update, stated, targets, turnover(update, byId))],
    problems
  };
};
