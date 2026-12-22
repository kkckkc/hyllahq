import type { ValueScope } from '../values/valueScope';
import { isDeepStrictEqual } from 'node:util';
import type { MergeSide } from '@hyllahq/api-types/entitiesContract';
import { DEFAULT_SOURCES, sourceRank } from '@hyllahq/api-types/attributeOwnership';
import type { AssetLinkDb, AssetRoleDb } from '../assets/db/assetLinksDatabase';
import type { RelationDb, RelationTypeDb } from '../relations/db/relationsDatabase';
import { wouldCreateRelationCycle } from '../relations/relationRules';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';

/** What of a record decides which variants are the same one. */
export type TreeNode = { id: string; parent_id: string | null; axis_key: string | null };

export type TreePlan = {
  /** Merged record to the record it is merged with, the two roots included. */
  pairs: Map<string, string>;
  /** Variants of the merged tree without a counterpart, with the record they move under. */
  moved: { id: string; parentId: string }[];
};

/**
 * Pairs the variants of two trees by their axis values, from the roots down. A variant without a
 * counterpart moves with everything below it. Both lists are root first, parents before children.
 */
export const pairTrees = (
  survivors: readonly TreeNode[],
  merged: readonly TreeNode[]
): TreePlan => {
  const pairs = new Map<string, string>([[merged[0]!.id, survivors[0]!.id]]);
  const moved: TreePlan['moved'] = [];
  for (const node of merged.slice(1)) {
    const parentId = pairs.get(node.parent_id!);
    // Below a variant that moves, everything goes along unchanged
    if (parentId === undefined) continue;
    const twin = survivors.find(
      other => other.parent_id === parentId && other.axis_key === node.axis_key
    );
    if (twin) pairs.set(node.id, twin.id);
    else moved.push({ id: node.id, parentId });
  }
  return { pairs, moved };
};

/**
 * The value of an `entity_reference` attribute with merged records replaced by their survivors.
 * A record never refers to itself; `undefined` when nothing is left.
 */
export const rewriteReference = (
  value: unknown,
  pairs: ReadonlyMap<string, string>,
  holderId: string
): unknown => {
  const map = (id: unknown) => pairs.get(id as string) ?? id;
  // A value that points at no merged record stays as it is
  if (![value].flat().some(id => pairs.has(id as string))) return value;
  if (!Array.isArray(value)) {
    const next = map(value);
    return next === holderId ? undefined : next;
  }
  const next = [...new Set(value.map(map))].filter(id => id !== holderId);
  return next.length === 0 ? undefined : next;
};

/** The value the policy shows among the candidates at one address; `undefined` when none. */
const shownValue = (candidates: readonly ValueCandidateDb[], sources: readonly string[]) =>
  candidates
    .flatMap(candidate => {
      const rank = sourceRank(sources, candidate.source);
      return candidate.state === 'active' && rank !== null ? [{ candidate, rank }] : [];
    })
    .toSorted((a, b) => a.rank - b.rank || a.candidate.source.localeCompare(b.candidate.source))[0]
    ?.candidate.value;

export type AddressPlan = {
  /** What the surviving record holds at the address afterwards. */
  candidates: ValueCandidateDb[];
  /** Both show a value, and not the same one, so a side has to be picked. */
  differs: boolean;
  survivorValue: unknown;
  mergedValue: unknown;
};

/**
 * What two records hold at one address becomes. When they show different values, the candidates
 * of the picked side replace the others. Otherwise all sources are kept; a source both have keeps
 * the candidate of the side that shows a value, the survivor when both do.
 */
export const planAddress = (
  survivor: readonly ValueCandidateDb[],
  merged: readonly ValueCandidateDb[],
  sources: readonly string[] = DEFAULT_SOURCES,
  side: MergeSide = 'survivor'
): AddressPlan => {
  const survivorValue = shownValue(survivor, sources);
  const mergedValue = shownValue(merged, sources);
  const differs =
    survivorValue !== undefined &&
    mergedValue !== undefined &&
    !isDeepStrictEqual(survivorValue, mergedValue);
  const result = (candidates: ValueCandidateDb[]) => ({
    candidates,
    differs,
    survivorValue,
    mergedValue
  });
  if (differs) return result([...(side === 'merged' ? merged : survivor)]);
  const [first, second] =
    survivorValue === undefined && mergedValue !== undefined
      ? [merged, survivor]
      : [survivor, merged];
  const taken = new Set(first.map(candidate => candidate.source));
  return result([...first, ...second.filter(candidate => !taken.has(candidate.source))]);
};

export type RelationPlan = {
  /** Relations that are gone, or that are stored again with another end. */
  changes: { before: RelationDb; after: RelationDb | null }[];
  dropped: { relation: RelationDb; reason: 'between' | 'repeated' }[];
  /** The label of an acyclic type that would get a cycle; null when there is none. */
  cycle: string | null;
};

/**
 * Points the relations of merged records at their survivors. `relations` are those touching either
 * tree; `acyclic` holds every relation of each acyclic type.
 */
export const planRelations = (
  relations: readonly RelationDb[],
  pairs: ReadonlyMap<string, string>,
  types: readonly RelationTypeDb[],
  acyclic: ReadonlyMap<string, readonly RelationDb[]>
): RelationPlan => {
  const typeOf = new Map(types.map(type => [type.code, type]));
  const mapped = (relation: RelationDb) =>
    pairs.has(relation.source_entity_id) || pairs.has(relation.target_entity_id);
  const kept = relations.filter(relation => !mapped(relation));
  const plan: RelationPlan = { changes: [], dropped: [], cycle: null };
  const edges = new Map(
    [...acyclic].map(([code, list]) => [code, list.filter(relation => !mapped(relation))])
  );
  for (const before of relations.filter(mapped).toSorted((a, b) => a.id.localeCompare(b.id))) {
    const after = {
      ...before,
      source_entity_id: pairs.get(before.source_entity_id) ?? before.source_entity_id,
      target_entity_id: pairs.get(before.target_entity_id) ?? before.target_entity_id
    };
    const type = typeOf.get(before.type_code)!;
    const between = after.source_entity_id === after.target_entity_id;
    const repeated = kept.some(
      other =>
        other.type_code === after.type_code &&
        other.source_entity_id === after.source_entity_id &&
        other.target_entity_id === after.target_entity_id &&
        (type.unique_endpoint_pair || isDeepStrictEqual(other.data, after.data))
    );
    if (between || repeated) {
      plan.changes.push({ before, after: null });
      plan.dropped.push({ relation: before, reason: between ? 'between' : 'repeated' });
      continue;
    }
    const graph = edges.get(type.code);
    if (graph) {
      if (wouldCreateRelationCycle(graph, after.source_entity_id, after.target_entity_id)) {
        plan.cycle = type.label;
      }
      graph.push(after);
    }
    kept.push(after);
    plan.changes.push({ before, after });
  }
  return plan;
};

export type AssetOp =
  /** The survivor has the asset in the role already; `twin` is that link. */
  | { op: 'drop'; link: AssetLinkDb; twin: AssetLinkDb | null }
  /** A link of the survivor gives up a single role. */
  | { op: 'demote'; link: AssetLinkDb; role: string; sortOrder: number }
  | { op: 'move'; link: AssetLinkDb; role: string; sortOrder: number };

export type AssetPlan = {
  ops: AssetOp[];
  /** Single roles both fill with different assets. */
  clashes: { role: AssetRoleDb; survivor: AssetLinkDb; merged: AssetLinkDb }[];
};

/**
 * What becomes of the asset links of a merged record. In a single role the picked side keeps the
 * role and the other goes to the role it demotes to, or is unlinked. `takes` says whether a role
 * takes the kind of an asset on these records.
 */
export const planAssets = (
  survivor: readonly AssetLinkDb[],
  merged: readonly AssetLinkDb[],
  roles: readonly AssetRoleDb[],
  sideOf: (role: string) => MergeSide,
  takes: (role: AssetRoleDb, assetId: string) => boolean
): AssetPlan => {
  const roleOf = new Map(roles.map(role => [role.code, role]));
  const plan: AssetPlan = { ops: [], clashes: [] };
  // What the survivor has as the plan goes
  const held = [...survivor];
  const nextOrder = (role: string) =>
    Math.max(-1, ...held.filter(link => link.role_code === role).map(link => link.sort_order)) + 1;
  const has = (assetId: string, role: string) =>
    held.some(link => link.asset_id === assetId && link.role_code === role);
  /** The role a displaced asset can go to, if any. */
  const demotion = (role: AssetRoleDb, assetId: string) => {
    const target = role.demote_to === null ? undefined : roleOf.get(role.demote_to);
    if (!target || !takes(target, assetId) || has(assetId, target.code)) return null;
    return target.code;
  };

  for (const link of merged) {
    const role = roleOf.get(link.role_code)!;
    const twin = held.find(
      other => other.asset_id === link.asset_id && other.role_code === link.role_code
    );
    if (twin) {
      plan.ops.push({ op: 'drop', link, twin });
      continue;
    }
    let target: string | null = link.role_code;
    const current = role.single ? held.find(other => other.role_code === role.code) : undefined;
    if (current) {
      plan.clashes.push({ role, survivor: current, merged: link });
      if (sideOf(role.code) === 'merged') {
        const to = demotion(role, current.asset_id);
        held.splice(held.indexOf(current), 1);
        if (to === null) plan.ops.push({ op: 'drop', link: current, twin: null });
        else {
          const sortOrder = nextOrder(to);
          plan.ops.push({ op: 'demote', link: current, role: to, sortOrder });
          held.push({ ...current, role_code: to, sort_order: sortOrder });
        }
      } else {
        target = demotion(role, link.asset_id);
      }
    }
    if (target === null) {
      plan.ops.push({ op: 'drop', link, twin: null });
      continue;
    }
    const sortOrder = nextOrder(target);
    plan.ops.push({ op: 'move', link, role: target, sortOrder });
    held.push({ ...link, role_code: target, sort_order: sortOrder });
  }
  return plan;
};

export const valueChoiceKey = (
  entityId: string,
  attributeId: string,
  { locale, catalog, channel }: ValueScope
) => ['value', entityId, attributeId, locale, catalog, channel].join('|');

export const assetChoiceKey = (entityId: string, role: string) =>
  ['asset', entityId, role].join('|');
