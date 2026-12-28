import { markBeforeDelete } from '../readiness/markStale';
import { sourceScope } from '../values/valueScope';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ORPCError } from '@orpc/server';
import type { MergePreview, MergeSide } from '@hyllahq/api-types/entitiesContract';
import { type Access, scopeOf } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { removeLink } from '../assets/assetLinkService';
import { recordHiddenChange, recordLinkChange } from '../assets/assetLinkHistory';
import { recordAudit } from '../audit/auditService';
import { categoryChange } from '../categories/categoryHistory';
import { settleRecord } from '../catalogs/catalogRules';
import { changeOverride, settleMembership } from '../categories/smartCategories';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { entityState, recordEntityEvent } from '../entities/entityAudit';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { identifierChange } from '../externalIdentifiers/identifierHistory';
import { type ChangeSetHandle, openChangeSet, recordHistory } from '../history/historyService';
import { recordRelationChange } from '../relations/relationHistory';
import { resolveValue } from '../values/resolveValue';
import type { CandidateKey, ValueCandidateDb } from '../values/db/valuesDatabase';
import {
  entityChain,
  isOutdated,
  applyRules,
  rebuildProjection,
  recordValueChange,
  subtree
} from '../values/valueService';
import { readTitles } from '../variants/variantTree';
import { groupsByAttribute, requireRecordRight } from '../workspace/recordAccess';
import { type AddressChange, type MergeChanges, planChanges } from './mergeChanges';
import { type MergeSnapshot, readSnapshot, revisionOf } from './mergeSnapshot';

export type MergeRequest = {
  workspaceId: string;
  mergedId: string;
  intoId: string;
};

type Writer = {
  workspaceId: string;
  actor: string;
  token?: string | null;
  source?: string;
};

type Context = Writer & { changeSet: ChangeSetHandle };

/**
 * Refuses the merge unless the user may change every record it touches: both trees, the other end
 * of each relation that changes, and every record whose reference is rewritten. Also every value it
 * changes on a record that stays, as the user may be limited to the values of some catalogs.
 */
const authorizeMerge = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  snapshot: MergeSnapshot,
  changes: MergeChanges
) => {
  const inside = new Set([...snapshot.merged, ...snapshot.survivors].map(entity => entity.id));
  const ids = new Set([
    ...inside,
    ...changes.relations.changes.flatMap(({ before }) =>
      [before.source_entity_id, before.target_entity_id].filter(id => !inside.has(id))
    ),
    ...snapshot.references.map(candidate => candidate.entity_id)
  ]);
  for (const id of ids) {
    await requireRecordRight(db, access, workspace, id, 'data.edit', true);
  }
  const groups = await groupsByAttribute(db, workspace);
  for (const {
    entityId,
    attributeId,
    locale,
    catalog,
    channel,
    before,
    keep
  } of changes.addresses) {
    const own = before.filter(candidate => candidate.entity_id === entityId);
    const same = own.length === keep.length && keep.every(candidate => own.includes(candidate));
    if (same) continue;
    await requireRecordRight(db, access, workspace, entityId, 'data.edit', true, {
      locale,
      catalog,
      channel,
      attributeGroups: groups.get(attributeId) ?? []
    });
  }
  const reach = scopeOf(access, 'data.edit');
  if (
    reach !== 'all' &&
    (changes.addedCatalogs.some(code => !reach.includes(code)) ||
      snapshot.assortmentOverrides.some(row => {
        const to = snapshot.tree.pairs.get(row.entity_id);
        return (
          to !== undefined &&
          row.entity_id !== snapshot.merged[0]!.id &&
          !row.by_rule &&
          !reach.includes(row.catalog_code) &&
          !snapshot.assortmentOverrides.some(
            existing => existing.entity_id === to && existing.catalog_code === row.catalog_code
          )
        );
      }))
  ) {
    throw new ORPCError('FORBIDDEN', {
      message: 'The merge adds the record to a catalog you do not have access to'
    });
  }
};

/** What the merge would do with the default choices. */
export const previewMerge = async (
  db: DatabaseAdapter,
  access: Access,
  { workspaceId, mergedId, intoId }: MergeRequest
): Promise<MergePreview> => {
  const snapshot = await readSnapshot(db, workspaceId, mergedId, intoId);
  const changes = planChanges(snapshot, {});
  await authorizeMerge(db, access, workspaceId, snapshot, changes);
  const cycle = changes.relations.cycle;
  if (cycle !== null) throw cycleError(cycle);
  return {
    revision: revisionOf(snapshot),
    choices: changes.choices,
    summary: changes.summary,
    dropped: changes.dropped,
    warnings: changes.warnings
  };
};

const cycleError = (type: string) =>
  new ORPCError('BAD_REQUEST', {
    message: `The merge would make a cycle of "${type}" relations. Remove one of them first`
  });

/** Writes one candidate, recorded as any other change to a value. */
const writeCandidate = async (
  tx: DatabaseAdapter,
  context: Context,
  codes: ReadonlyMap<string, string>,
  key: CandidateKey,
  next: ValueCandidateDb | null
) => {
  const previous = await tx.values.getCandidate(key);
  if (previous === null && next === null) return;
  if (next) await tx.values.upsertCandidate(next);
  else await tx.values.deleteCandidate(key);
  if (previous && next && previous.state === next.state) {
    if (isDeepStrictEqual(previous.value, next.value)) return;
  }
  await recordValueChange(tx, context.changeSet, key, previous, next);
  const describe = (candidate: ValueCandidateDb | null) =>
    candidate && {
      locale: candidate.locale,
      catalog: candidate.catalog,
      channel: candidate.channel,
      source: candidate.source,
      state: candidate.state,
      value: candidate.value
    };
  await recordAudit(tx, context, [
    {
      kind: 'value',
      targetId: key.attribute_id,
      label: codes.get(key.attribute_id) ?? key.attribute_id,
      action: previous === null ? 'create' : next === null ? 'delete' : 'update',
      entityId: key.entity_id,
      old: describe(previous),
      new: describe(next)
    }
  ]);
};

const keyFor = (candidate: ValueCandidateDb, entityId: string): CandidateKey => ({
  workspace_id: candidate.workspace_id,
  entity_id: entityId,
  attribute_id: candidate.attribute_id,
  locale: candidate.locale,
  catalog: candidate.catalog,
  channel: candidate.channel,
  source: candidate.source
});

const applyValues = async (
  tx: DatabaseAdapter,
  context: Context,
  snapshot: MergeSnapshot,
  addresses: readonly AddressChange[]
) => {
  const codes = new Map(snapshot.attributes.map(one => [one.id, one.code]));
  for (const { entityId, before, keep } of addresses) {
    const kept = new Set(keep.map(candidate => candidate.source));
    for (const candidate of before) {
      if (candidate.entity_id !== entityId || !kept.has(candidate.source)) {
        await writeCandidate(tx, context, codes, keyFor(candidate, candidate.entity_id), null);
      }
    }
    for (const candidate of keep) {
      await writeCandidate(tx, context, codes, keyFor(candidate, entityId), {
        ...candidate,
        entity_id: entityId
      });
    }
  }
};

/** What the locale a translation was made from shows for a record. */
const shownSource = async (
  db: DatabaseAdapter,
  snapshot: MergeSnapshot,
  workspaceId: string,
  chain: string[],
  translation: ValueCandidateDb
) =>
  resolveValue({
    chain,
    candidates: (await db.values.listCandidates(workspaceId, chain)).filter(
      candidate => candidate.attribute_id === translation.attribute_id
    ),
    ...(await sourceScope(db, workspaceId, translation.source_locale!, translation)),
    fallbacks: [],
    ...(snapshot.policies.has(translation.attribute_id)
      ? { sources: snapshot.policies.get(translation.attribute_id)!.sources }
      : {})
  })?.value;

/** Which translations are current before the merge, and what each was translated from. */
const readTranslations = async (
  db: DatabaseAdapter,
  snapshot: MergeSnapshot,
  workspaceId: string
) => {
  const translations = [];
  for (const candidate of snapshot.candidates) {
    if (candidate.source_locale === null) continue;
    const chain = await entityChain(db, workspaceId, candidate.entity_id);
    translations.push({
      candidate,
      current: !(await isOutdated(db, workspaceId, chain, candidate)),
      source: await shownSource(db, snapshot, workspaceId, chain, candidate)
    });
  }
  return translations;
};

/**
 * The merge changes where values are, which would by itself make translations look outdated. One
 * that was current stays so when what it was translated from shows the same as before; any other
 * stays outdated.
 */
const carryTranslations = async (
  tx: DatabaseAdapter,
  context: Context,
  snapshot: MergeSnapshot,
  translations: Awaited<ReturnType<typeof readTranslations>>
) => {
  for (const { candidate, current, source } of translations) {
    const entityId = snapshot.tree.pairs.get(candidate.entity_id) ?? candidate.entity_id;
    const now = await tx.values.getCandidate(keyFor(candidate, entityId));
    // Replaced by the other side's value, which is handled as that translation
    if (!now || !isDeepStrictEqual(now.value, candidate.value)) continue;
    if (now.updated_at.getTime() !== candidate.updated_at.getTime()) continue;
    const chain = await entityChain(tx, context.workspaceId, entityId);
    const same = isDeepStrictEqual(
      await shownSource(tx, snapshot, context.workspaceId, chain, now),
      source
    );
    await tx.values.upsertCandidate({
      ...now,
      source_sequence: current && same ? context.changeSet.sequence : 0
    });
  }
};

/** Moves the open conflicts along with the values they are about, and closes what no longer holds. */
const applyConflicts = async (
  tx: DatabaseAdapter,
  context: Context,
  snapshot: MergeSnapshot,
  open: Awaited<ReturnType<DatabaseAdapter['conflicts']['listOpenForEntities']>>
) => {
  const { pairs } = snapshot.tree;
  const now = new Date();
  // Those of the surviving records first, so that a moved one can take the place of a closed one
  const ordered = open.toSorted(
    (a, b) => Number(pairs.has(a.entity_id)) - Number(pairs.has(b.entity_id))
  );
  for (const conflict of ordered) {
    const entityId = pairs.get(conflict.entity_id) ?? conflict.entity_id;
    const address = {
      workspace_id: conflict.workspace_id,
      entity_id: entityId,
      attribute_id: conflict.attribute_id,
      locale: conflict.locale,
      catalog: conflict.catalog,
      channel: conflict.channel
    };
    const manual = await tx.values.getCandidate({ ...address, source: 'ui' });
    const upstream = await tx.values.getCandidate({ ...address, source: conflict.source });
    const holds =
      manual?.state === 'active' &&
      upstream?.state === 'active' &&
      isDeepStrictEqual(manual.value, conflict.manual_value) &&
      isDeepStrictEqual(upstream.value, conflict.upstream_value);
    const moved = entityId !== conflict.entity_id;
    if (moved || !holds) {
      await tx.conflicts.closeConflict(context.workspaceId, conflict.id, 'superseded', null, now);
    }
    if (moved && holds) {
      await tx.conflicts.upsertOpen({
        ...conflict,
        id: randomUUID(),
        entity_id: entityId,
        updated_at: now
      });
    }
  }
};

const applyIdentifiers = async (tx: DatabaseAdapter, context: Context, snapshot: MergeSnapshot) => {
  for (const identifier of snapshot.identifiers) {
    const target = snapshot.tree.pairs.get(identifier.entity_id);
    if (target === undefined) continue;
    const { system, id, entity_id } = identifier;
    await tx.externalIdentifiers.remove(context.workspaceId, entity_id, system, id);
    await tx.externalIdentifiers.add({ ...identifier, entity_id: target });
    await recordHistory(tx, context.changeSet, [
      identifierChange(entity_id, system, id, true),
      identifierChange(target, system, id, false)
    ]);
  }
};

const applyCategories = async (tx: DatabaseAdapter, context: Context, snapshot: MergeSnapshot) => {
  const externalTrees = new Set(
    (await tx.categories.listTrees(context.workspaceId))
      .filter(tree => tree.source !== null)
      .map(tree => tree.code)
  );
  for (const { entity_id, category } of snapshot.categories) {
    const target = snapshot.tree.pairs.get(entity_id);
    if (target === undefined) continue;
    if (category.rule !== null) {
      const overrideOf = (id: string) =>
        snapshot.categoryOverrides.find(
          row => row.entity_id === id && row.category_id === category.id
        );
      await tx.categories.removeFromCategory(context.workspaceId, entity_id, category.id);
      await recordHistory(tx, context.changeSet, [categoryChange(entity_id, category, true)]);
      // A pin moves along, unless it was decided for the target itself
      if (overrideOf(entity_id)?.kind === 'pin' && !overrideOf(target)) {
        await changeOverride(tx, context, target, category, 'pin');
      }
      await settleMembership(tx, context, target, category);
      continue;
    }
    // In an imported taxonomy a record has one category, so the target keeps its own
    const external = externalTrees.has(category.tree_code);
    const held = snapshot.categories.some(
      row =>
        row.entity_id === target &&
        (row.category.id === category.id ||
          (external && row.category.tree_code === category.tree_code))
    );
    await tx.categories.removeFromCategory(context.workspaceId, entity_id, category.id);
    if (!held) {
      await tx.categories.addToCategory(context.workspaceId, target, category.id, new Date());
    }
    await recordHistory(tx, context.changeSet, [
      categoryChange(entity_id, category, true),
      ...(held ? [] : [categoryChange(target, category, false)])
    ]);
  }
};

const applyRelations = async (
  tx: DatabaseAdapter,
  context: Context,
  changes: MergeChanges['relations']['changes']
) => {
  // All removals first, so that no new end meets a relation that is about to go
  for (const { before } of changes) {
    await tx.relations.deleteRelation(context.workspaceId, before.id);
    await recordRelationChange(tx, context, before, undefined);
  }
  for (const { after } of changes) {
    if (after === null) continue;
    await tx.relations.createRelation(after);
    await recordRelationChange(tx, context, undefined, after);
  }
};

const applyAssets = async (
  tx: DatabaseAdapter,
  context: Context,
  snapshot: MergeSnapshot,
  changes: MergeChanges
) => {
  const { pairs } = snapshot.tree;
  const hide = async (entityId: string, linkId: string) => {
    const link = await tx.assetLinks.getLink(context.workspaceId, linkId);
    if (!link) return;
    const hidden = await tx.assetLinks.listHidden(context.workspaceId, [entityId]);
    if (hidden.some(row => row.link_id === linkId)) return;
    await tx.assetLinks.hide(context.workspaceId, entityId, linkId, new Date());
    await recordHiddenChange(tx, context, entityId, link, true);
  };

  for (const op of changes.assetOps) {
    if (op.op === 'drop') {
      // A record that hid the dropped link goes on hiding the same asset
      if (op.twin) {
        for (const row of await tx.assetLinks.listHiddenOfLink(context.workspaceId, op.link.id)) {
          await hide(pairs.get(row.entity_id) ?? row.entity_id, op.twin.id);
        }
      }
      await removeLink(tx, context, op.link);
      continue;
    }
    const entityId = pairs.get(op.link.entity_id) ?? op.link.entity_id;
    const moved = {
      ...op.link,
      entity_id: entityId,
      role_code: op.role,
      sort_order: op.sortOrder
    };
    if (entityId !== op.link.entity_id) {
      await recordLinkChange(tx, context, op.link, undefined);
      await tx.assetLinks.setLinkEntity(context.workspaceId, op.link.id, entityId);
      await tx.assetLinks.updateLink(moved);
      await recordLinkChange(tx, context, undefined, moved);
    } else {
      await tx.assetLinks.updateLink(moved);
      await recordLinkChange(tx, context, op.link, moved);
    }
  }

  for (const { entity_id, link_id } of snapshot.hidden) {
    const target = pairs.get(entity_id);
    if (target !== undefined) await hide(target, link_id);
  }
};

/** Moves the variants that have no counterpart under the survivor of their parent. */
const moveVariants = async (tx: DatabaseAdapter, context: Context, snapshot: MergeSnapshot) => {
  for (const { id, parentId } of snapshot.tree.moved) {
    const entity = snapshot.merged.find(one => one.id === id)!;
    const moved: EntityDb = { ...entity, parent_id: parentId, updated_at: new Date() };
    await tx.entities.updateEntity(moved);
    await recordEntityEvent(tx, context, 'move', entity, moved);
  }
};

/** Records where each merged record went, then removes it, variants before their parents. */
const removeMerged = async (
  tx: DatabaseAdapter,
  context: Context,
  snapshot: MergeSnapshot,
  titles: ReadonlyMap<string, string | null>
) => {
  const { pairs } = snapshot.tree;
  const gone = snapshot.merged.filter(entity => pairs.has(entity.id)).toReversed();
  for (const entity of gone) {
    const target = pairs.get(entity.id)!;
    await recordHistory(tx, context.changeSet, [
      {
        entityId: entity.id,
        kind: 'field',
        targetKey: 'merged_into',
        old: null,
        new: target
      },
      {
        entityId: target,
        kind: 'field',
        targetKey: 'merged_from',
        old: null,
        new: entity.id
      }
    ]);
    await recordAudit(tx, context, [
      {
        kind: 'entity',
        targetId: entity.id,
        label: entity.id,
        action: 'merge',
        entityId: entity.id,
        old: {
          ...entityState(
            entity,
            snapshot.effectiveCatalogs
              .filter(row => row.entity_id === entity.id)
              .map(row => row.catalog_code)
          ),
          catalog_overrides: snapshot.assortmentOverrides.filter(row => row.entity_id === entity.id)
        },
        new: { merged_into: target }
      }
    ]);
    await tx.merges.recordMerge({
      workspace_id: context.workspaceId,
      merged_id: entity.id,
      into_id: target,
      label: titles.get(entity.id) ?? entity.id,
      sequence: context.changeSet.sequence,
      merged_by: context.actor,
      merged_at: new Date()
    });
    // Its discussions and signals go to the record that survives, before the delete would take
    // them along
    await tx.comments.moveThreads(context.workspaceId, entity.id, target);
    await tx.signals.moveSignals(context.workspaceId, entity.id, target);
    await markBeforeDelete(tx, context.workspaceId, entity.id);
    await tx.entities.deleteEntity(context.workspaceId, entity.id);
  }
};

/**
 * Merges a record and its variants into another, in one transaction and as one version. Returns
 * the surviving record.
 */
export const mergeEntities = (
  db: DatabaseAdapter,
  access: Access,
  writer: Writer,
  { mergedId, intoId }: Omit<MergeRequest, 'workspaceId'>,
  revision: string,
  choices: Readonly<Record<string, MergeSide>>
): Promise<EntityDb> =>
  db.core.transaction(async tx => {
    const { workspaceId } = writer;
    // In a fixed order, so that two merges of the same records cannot wait for each other
    for (const id of [mergedId, intoId].toSorted()) {
      await tx.catalogs.lockAssortment(workspaceId, id);
    }
    // Takes the workspace write lock before reading what is compared with the revision
    const changeSet = await openChangeSet(tx, writer);
    const snapshot = await readSnapshot(tx, workspaceId, mergedId, intoId);
    const changes = planChanges(snapshot, choices);
    await authorizeMerge(tx, access, workspaceId, snapshot, changes);
    if (revisionOf(snapshot) !== revision) {
      throw new ORPCError('CONFLICT', {
        message: 'The records have changed since they were compared. Review the merge again'
      });
    }
    const known = new Set(changes.choices.map(choice => choice.key));
    if (Object.keys(choices).some(key => !known.has(key))) {
      throw new ORPCError('BAD_REQUEST', { message: 'A choice is not one of the merge' });
    }
    if (changes.relations.cycle !== null) throw cycleError(changes.relations.cycle);

    const context: Context = { ...writer, changeSet };
    const [mergedRoot, survivorRoot] = [snapshot.merged[0]!, snapshot.survivors[0]!];
    const titles = await readTitles(
      tx,
      workspaceId,
      snapshot.merged.map(entity => entity.id)
    );
    const translations = await readTranslations(tx, snapshot, workspaceId);
    const open = await tx.conflicts.listOpenForEntities(
      workspaceId,
      [...snapshot.merged, ...snapshot.survivors].map(entity => entity.id)
    );

    await moveVariants(tx, context, snapshot);
    await applyValues(tx, context, snapshot, changes.addresses);
    await applyConflicts(tx, context, snapshot, open);
    await applyIdentifiers(tx, context, snapshot);
    await applyCategories(tx, context, snapshot);
    await applyRelations(tx, context, changes.relations.changes);
    await applyAssets(tx, context, snapshot, changes);
    for (const [from, to] of snapshot.tree.pairs) {
      // What rules propose is worked out again for the record that stays
      for (const request of await tx.changeRequests.listOpen(workspaceId, [from])) {
        if (request.rule_code === null) continue;
        await tx.changeRequests.updateRequest(
          { ...request, status: 'withdrawn', updated_at: new Date() },
          request.status
        );
      }
      await tx.changeRequests.moveToEntity(workspaceId, from, to);
      await tx.importSources.moveFingerprints(workspaceId, from, to);
      await tx.workspacePublications.moveReceived(workspaceId, from, to);
      await tx.ai.moveProposals(workspaceId, from, to, new Date());
    }
    for (const code of changes.addedCatalogs) {
      await tx.catalogs.addToCatalog(workspaceId, survivorRoot.id, code, new Date());
    }
    for (const [from, to] of snapshot.tree.pairs) {
      if (from === mergedRoot.id) continue;
      const before = await tx.catalogs.listOverrides(workspaceId, [to]);
      const incoming = snapshot.assortmentOverrides.filter(
        row =>
          row.entity_id === from &&
          !row.by_rule &&
          !before.some(existing => !existing.by_rule && existing.catalog_code === row.catalog_code)
      );
      if (incoming.length === 0) continue;
      const entity = (await tx.entities.getEntity(workspaceId, to))!;
      for (const row of incoming)
        await tx.catalogs.setOverride(workspaceId, to, row.catalog_code, row.included);
      const after = await tx.catalogs.listOverrides(workspaceId, [to]);
      await recordEntityEvent(tx, context, 'update', entity, entity, {
        before: before.filter(row => row.included).map(row => row.catalog_code),
        after: after.filter(row => row.included).map(row => row.catalog_code),
        overridesBefore: before,
        overridesAfter: after
      });
    }
    await removeMerged(tx, context, snapshot, titles);

    const updated: EntityDb = { ...survivorRoot, updated_at: new Date() };
    await tx.entities.updateEntity(updated);
    const overrides = {
      before: snapshot.assortmentOverrides.filter(row => row.entity_id === survivorRoot.id),
      after: await tx.catalogs.listOverrides(workspaceId, [survivorRoot.id])
    };
    await recordEntityEvent(tx, context, 'update', survivorRoot, updated, {
      before: overrides.before.filter(row => row.included).map(row => row.catalog_code),
      after: overrides.after.filter(row => row.included).map(row => row.catalog_code),
      overridesBefore: overrides.before,
      overridesAfter: overrides.after
    });
    await carryTranslations(tx, context, snapshot, translations);

    const stale = new Set<string>();
    const roots = [updated.id, ...snapshot.references.map(candidate => candidate.entity_id)];
    for (const root of roots) {
      for (const id of await subtree(tx, workspaceId, root)) stale.add(id);
    }
    for (const id of stale) await rebuildProjection(tx, workspaceId, id);
    // The merge writes what it moves past the value service, which would run the rules
    for (const root of roots) await applyRules(tx, context, root);
    await refreshCompletenessBelow(tx, workspaceId, [updated.id]);
    // What the conditions of catalogs say of it can have changed with its values
    for (const catalog of await tx.catalogs.listRuleCatalogs(workspaceId)) {
      await settleRecord(tx, context, updated, catalog);
    }
    return updated;
  });
