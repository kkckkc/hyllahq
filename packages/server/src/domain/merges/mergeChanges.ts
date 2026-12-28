import { allowsLink } from '@hyllahq/api-types/allowedAssetRoles';
import type { MergeChoice, MergePreview, MergeSide } from '@hyllahq/api-types/entitiesContract';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import {
  type AssetOp,
  assetChoiceKey,
  planAddress,
  planAssets,
  planRelations,
  rewriteReference,
  valueChoiceKey
} from './mergePlan';
import type { MergeSnapshot } from './mergeSnapshot';

type Choices = Readonly<Record<string, MergeSide>>;

/**
 * One value address of a record of the surviving tree that the merge writes. The candidates keep
 * the id of the record they are on now; `keep` is what the address holds afterwards.
 */
export type AddressChange = {
  entityId: string;
  attributeId: string;
  locale: string;
  catalog: string;
  channel: string;
  before: ValueCandidateDb[];
  keep: ValueCandidateDb[];
};

const scope = (stored: string) => (stored === '' ? '*' : stored);

/** The value writes, and the values that the two records disagree about. */
const planValues = (snapshot: MergeSnapshot, choices: Choices) => {
  const { tree, attributes, policies, misplaced } = snapshot;
  const mergedRoot = snapshot.merged[0]!.id;
  const attributeOf = new Map(attributes.map(attribute => [attribute.id, attribute]));
  const targetOf = (id: string) => tree.pairs.get(id) ?? id;
  const dropped: string[] = [];

  /** The candidate with references to merged records rewritten; null when nothing is left. */
  const rewritten = (candidate: ValueCandidateDb, holder: string): ValueCandidateDb | null => {
    if (attributeOf.get(candidate.attribute_id)?.type !== 'entity_reference') return candidate;
    const value = rewriteReference(candidate.value, tree.pairs, holder);
    if (value !== undefined) return { ...candidate, value };
    dropped.push(
      `A reference from the record to itself in ${attributeOf.get(candidate.attribute_id)!.code}`
    );
    return null;
  };

  const addresses = Map.groupBy([...snapshot.candidates, ...snapshot.references], candidate =>
    JSON.stringify([
      targetOf(candidate.entity_id),
      candidate.attribute_id,
      candidate.locale,
      candidate.catalog,
      candidate.channel
    ])
  );
  const changes: AddressChange[] = [];
  const conflicting: MergeChoice[] = [];
  let moved = 0;
  for (const [key, before] of addresses) {
    const [entityId, attributeId, locale, catalog, channel] = JSON.parse(key) as [
      string,
      string,
      string,
      string,
      string
    ];
    const own = before.filter(candidate => candidate.entity_id === entityId);
    let other = before.filter(candidate => candidate.entity_id !== entityId);
    if (misplaced.has(attributeId) && other.some(one => one.entity_id === mergedRoot)) {
      dropped.push(
        `The value of ${attributeOf.get(attributeId)!.code}, which belongs to a variant level`
      );
      other = [];
    }
    const usable = (list: ValueCandidateDb[]) =>
      list.flatMap(candidate => rewritten(candidate, entityId) ?? []);
    const choiceKey = valueChoiceKey(entityId, attributeId, { locale, catalog, channel });
    const plan = planAddress(
      usable(own),
      usable(other),
      policies.get(attributeId)?.sources,
      choices[choiceKey]
    );
    if (plan.differs) {
      conflicting.push({
        key: choiceKey,
        kind: 'value',
        entity_id: entityId,
        merged_entity_id: other[0]!.entity_id,
        attribute_id: attributeId,
        locale: scope(locale),
        catalog: scope(catalog),
        channel: scope(channel),
        role: null,
        survivor_value: plan.survivorValue,
        merged_value: plan.mergedValue
      });
    }
    if (own.length === 0 && plan.candidates.length > 0) moved++;
    const unchanged =
      plan.candidates.length === before.length &&
      plan.candidates.every(candidate => before.includes(candidate));
    if (!unchanged || before.some(candidate => candidate.entity_id !== entityId)) {
      changes.push({
        entityId,
        attributeId,
        locale,
        catalog,
        channel,
        before,
        keep: plan.candidates
      });
    }
  }
  return { changes, conflicting, moved, dropped };
};

const planLinks = (snapshot: MergeSnapshot, choices: Choices) => {
  const { tree, roles, acceptedRoles, links, assets } = snapshot;
  const ops: AssetOp[] = [];
  const conflicting: MergeChoice[] = [];
  const dropped: string[] = [];
  const assetValue = (id: string) => ({ asset_id: id, name: assets.get(id)?.name ?? id });
  for (const [mergedId, entityId] of tree.pairs) {
    const plan = planAssets(
      links.filter(link => link.entity_id === entityId),
      links.filter(link => link.entity_id === mergedId),
      roles,
      role => choices[assetChoiceKey(entityId, role)] ?? 'survivor',
      (role, assetId) => {
        const kind = assets.get(assetId)?.kind;
        return kind !== undefined && allowsLink(acceptedRoles, role.code, kind);
      }
    );
    ops.push(...plan.ops);
    for (const { role, survivor, merged } of plan.clashes) {
      conflicting.push({
        key: assetChoiceKey(entityId, role.code),
        kind: 'asset',
        entity_id: entityId,
        merged_entity_id: mergedId,
        attribute_id: null,
        locale: '*',
        catalog: '*',
        channel: '*',
        role: role.code,
        survivor_value: assetValue(survivor.asset_id),
        merged_value: assetValue(merged.asset_id)
      });
    }
    for (const op of plan.ops) {
      if (op.op !== 'drop' || op.twin !== null) continue;
      const role = roles.find(one => one.code === op.link.role_code)!;
      dropped.push(`${assetValue(op.link.asset_id).name} is unlinked from ${role.label}`);
    }
  }
  return { ops, conflicting, dropped };
};

/** Everything a merge would do, given the choices. Nothing here reads or writes. */
export const planChanges = (snapshot: MergeSnapshot, choices: Choices) => {
  const { tree, identifiers, categories, relationTypes } = snapshot;
  const values = planValues(snapshot, choices);
  const assets = planLinks(snapshot, choices);
  const relations = planRelations(snapshot.relations, tree.pairs, relationTypes, snapshot.acyclic);
  const targetOf = (id: string) => tree.pairs.get(id) ?? id;

  const mergedIdentifiers = identifiers.filter(one => tree.pairs.has(one.entity_id));
  const systems = new Set(
    mergedIdentifiers
      .filter(one =>
        identifiers.some(
          other => other.system === one.system && other.entity_id === targetOf(one.entity_id)
        )
      )
      .map(one => one.system)
  );
  const warnings = [...systems].map(
    system =>
      `The record will have more than one identifier in ${system}. Importing rows for both may overwrite each other`
  );

  const [mergedRoot, survivorRoot] = [snapshot.merged[0]!.id, snapshot.survivors[0]!.id];
  // What the conditions of a catalog placed stays up to them; only what was set by hand moves
  const byHand = snapshot.assortmentOverrides.filter(row => !row.by_rule);
  const addedCatalogs = byHand
    .filter(
      row =>
        row.entity_id === mergedRoot &&
        row.included &&
        !byHand.some(
          other => other.entity_id === survivorRoot && other.catalog_code === row.catalog_code
        )
    )
    .map(row => row.catalog_code);
  // By the criteria of a smart category the surviving record is in it or not; only a pin moves
  const moves = ({ entity_id, category }: MergeSnapshot['categories'][number]) =>
    category.rule === null ||
    (snapshot.categoryOverrides.some(
      row => row.entity_id === entity_id && row.category_id === category.id && row.kind === 'pin'
    ) &&
      !snapshot.categoryOverrides.some(
        row => row.entity_id === targetOf(entity_id) && row.category_id === category.id
      ));
  const addedCategories = categories.filter(
    row =>
      tree.pairs.has(row.entity_id) &&
      moves(row) &&
      !categories.some(
        other =>
          other.entity_id === targetOf(row.entity_id) && other.category.id === row.category.id
      )
  );

  const labelOf = (code: string) => relationTypes.find(type => type.code === code)!.label;
  const dropped = [
    ...values.dropped,
    ...assets.dropped,
    ...relations.dropped.map(({ relation, reason }) =>
      reason === 'between'
        ? `A "${labelOf(relation.type_code)}" relation between the two records`
        : `A "${labelOf(relation.type_code)}" relation that the surviving record already has`
    )
  ];

  const choiceList = [...values.conflicting, ...assets.conflicting].toSorted((a, b) =>
    a.key.localeCompare(b.key)
  );
  const summary: MergePreview['summary'] = {
    merged_variants: tree.pairs.size - 1,
    moved_variants: snapshot.merged.length - tree.pairs.size,
    values: values.moved,
    identifiers: mergedIdentifiers.length,
    relations: relations.changes.filter(change => change.after !== null).length,
    assets: assets.ops.filter(op => op.op === 'move').length,
    categories: addedCategories.length,
    catalogs: addedCatalogs.length,
    references: snapshot.references.length
  };
  return {
    addresses: values.changes,
    assetOps: assets.ops,
    relations,
    addedCatalogs,
    choices: choiceList,
    summary,
    dropped: [...new Set(dropped)],
    warnings
  };
};

export type MergeChanges = ReturnType<typeof planChanges>;
