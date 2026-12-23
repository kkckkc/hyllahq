import { createHash } from 'node:crypto';
import type {
  StructuralChange,
  StructuralDiff,
  StructuralPreview
} from '@hyllahq/api-types/structuralChangesContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { found } from '../../utils/orpcHelpers';

import {
  linkAsset,
  LinkConflict,
  LinkRefused,
  listEntityAssets,
  moveLink,
  orderLinks,
  removeLink,
  setAlt,
  setLinkChannels,
  setLinkHidden,
  type LinkContext
} from '../assets/assetLinkService';
import { assortmentSettings, changeAssortment } from '../catalogs/assortmentService';
import { addIdentifier, removeIdentifier } from '../externalIdentifiers/identifierService';
import { categoryRef } from '../categories/categoryRefs';
import { readTitles } from '../variants/variantTree';
import { listChannelCategories } from '../categories/taxonomiesOrpc';
import { excludedCategories, recordCategories } from '../categories/categoriesOrpc';
import { assignCategory, removeCategory } from '../categories/classificationService';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import {
  assetAltLocale,
  netChanges,
  openChangeSet,
  type ChangeSetHandle
} from '../history/historyService';
import { requireUnmerged } from '../merges/mergedRecords';
import {
  createRelationChecked,
  deleteRelationChecked,
  updateRelationChecked,
  RelationRuleError
} from '../relations/relationService';
import { listEntityRelations } from '../relations/relationsOrpc';
import { entityChain } from '../values/valueService';
import {
  requireRecordRight,
  rightOnRecord,
  valueReachesOf,
  viewableLocales
} from '../workspace/recordAccess';
import type { Actor } from './changeRequestService';
import type { StoredStructure } from './db/changeRequestsDatabase';

const invalid = (message: string) => new ORPCError('BAD_REQUEST', { message });
const conflict = (message: string) => new ORPCError('CONFLICT', { message });
const targets = (change: StructuralChange) =>
  'source_id' in change ? [change.source_id, change.target_id] : [change.entity_id];

export const requireStructuralRights = async (
  db: DatabaseAdapter,
  actor: Actor,
  anchor: string,
  changes: readonly StructuralChange[],
  capability: 'data.edit' | 'data.approve' | 'data.view',
  allowMissing = false
) => {
  found(await db.entities.getEntity(actor.workspaceId, anchor), 'Entity not found');
  await requireRecordRight(db, actor.access, actor.workspaceId, anchor, 'data.view', true);
  for (const change of changes) {
    if (!allowMissing && change.entity_id !== anchor && change.kind !== 'asset.link') {
      throw invalid('The change must concern the record of the request');
    }
    for (const id of targets(change)) {
      if (allowMissing && !(await db.entities.getEntity(actor.workspaceId, id))) continue;
      await requireRecordRight(
        db,
        actor.access,
        actor.workspaceId,
        id,
        capability,
        true,
        change.kind === 'asset.alt'
          ? { locale: change.locale, catalog: '', channel: '', attributeGroups: [] }
          : undefined
      );
      if (capability !== 'data.view' && !allowMissing)
        await requireUnmerged(db, actor.access, actor.workspaceId, id);
    }
  }
};

export const mayStructure = async (
  db: DatabaseAdapter,
  actor: Actor,
  anchor: string,
  changes: readonly StructuralChange[],
  capability: 'data.approve' | 'data.view'
) => {
  try {
    await requireStructuralRights(db, actor, anchor, changes, capability, true);
    return true;
  } catch (error) {
    if (!(error instanceof ORPCError)) throw error;
    return false;
  }
};

const applyCategory = async (
  db: DatabaseAdapter,
  context: LinkContext,
  change: Extract<StructuralChange, { kind: 'category.add' | 'category.remove' }>
) => {
  const category = found(
    await db.categories.getCategory(context.workspaceId, change.category_id),
    'Category not found'
  );
  if (change.kind === 'category.add') {
    await assignCategory(db, context, change.entity_id, category);
  } else {
    await removeCategory(db, context, change.entity_id, category.id);
  }
};

const applyRelation = async (
  db: DatabaseAdapter,
  context: LinkContext,
  change: Extract<StructuralChange, { source_id: string }>
) => {
  const workspace = context.workspaceId;
  if (![change.source_id, change.target_id].includes(change.entity_id))
    throw invalid('The relation must involve the record');
  if (change.kind === 'relation.create') {
    if (await db.relations.getRelation(workspace, change.relation_id))
      throw conflict('Relation already exists');
    const type = found(
      await db.relations.getType(workspace, change.type_code),
      'Relation type not found'
    );
    await createRelationChecked(db, context, type, { ...change, id: change.relation_id });
    return;
  }
  const existing = found(
    await db.relations.getRelation(workspace, change.relation_id),
    'Relation not found'
  );
  if (
    existing.source_entity_id !== change.source_id ||
    existing.target_entity_id !== change.target_id
  )
    throw conflict('Relation endpoints changed');
  if (change.kind === 'relation.delete') await deleteRelationChecked(db, context, existing);
  else await updateRelationChecked(db, context, existing, change);
};

const applyAsset = async (
  db: DatabaseAdapter,
  context: LinkContext,
  anchor: string,
  change: Extract<StructuralChange, { kind: `asset.${string}` }>
) => {
  const workspace = context.workspaceId;
  const id = change.entity_id;
  if (change.kind === 'asset.link') {
    if (!(await entityChain(db, workspace, anchor)).includes(id))
      throw invalid('Assets may be linked on this record or a level above it');
    if (await db.assetLinks.getLink(workspace, change.link_id))
      throw conflict('Asset link already exists');
    const role = found(await db.assetLinks.getRole(workspace, change.role), 'Asset role not found');
    const asset = found(await db.assets.getAsset(workspace, change.asset_id), 'Asset not found');
    if (!role.kinds.includes(asset.kind)) throw invalid('Asset kind does not fit the role');
    await linkAsset(db, context, id, asset.id, role, change.link_id);
    return;
  }
  if (change.kind === 'asset.order') {
    await orderLinks(db, context, id, change.role, change.links);
    return;
  }
  const link = found(
    await db.assetLinks.getLink(workspace, change.link_id),
    'Asset link not found'
  );
  if (change.kind === 'asset.hide') {
    if (link.entity_id === id || !(await entityChain(db, workspace, id)).includes(link.entity_id))
      throw invalid('Only an inherited link may be hidden');
    await setLinkHidden(db, context, id, link, change.hidden);
    return;
  }
  if (link.entity_id !== id) throw invalid('Only the record’s own link may be changed');
  switch (change.kind) {
    case 'asset.unlink':
      await removeLink(db, context, link);
      break;
    case 'asset.move': {
      const role = found(
        await db.assetLinks.getRole(workspace, change.role),
        'Asset role not found'
      );
      const asset = found(await db.assets.getAsset(workspace, link.asset_id), 'Asset not found');
      if (!role.kinds.includes(asset.kind)) throw invalid('Asset kind does not fit the role');
      if (role.code !== link.role_code) await moveLink(db, context, link, role);
      break;
    }
    case 'asset.alt': {
      const asset = found(await db.assets.getAsset(workspace, link.asset_id), 'Asset not found');
      if (asset.kind !== 'image') throw invalid('Only an image has alt text');
      found(await db.locales.getLocale(workspace, change.locale), 'Locale not found');
      await setAlt(db, context, link, change.locale, change.text);
      break;
    }
    case 'asset.channels': {
      await setLinkChannels(db, context, link, change.channels);
      break;
    }
  }
};

const applyCatalog = async (
  db: DatabaseAdapter,
  actor: Actor,
  changeSet: ChangeSetHandle,
  author: string,
  change: Extract<StructuralChange, { kind: 'catalog.set' }>
) => {
  // The right on the record is checked by requireStructuralRights; the author's reach when proposing
  await changeAssortment(
    db,
    { workspaceId: actor.workspaceId, actor: author, access: actor.access, changeSet },
    change.entity_id,
    change.catalog_code,
    change.mode,
    { checkReach: author === actor.userId, checkRight: false }
  );
};

const applyIdentifier = async (
  db: DatabaseAdapter,
  actor: Actor,
  changeSet: ChangeSetHandle,
  author: string,
  change: Extract<StructuralChange, { kind: 'identifier.add' | 'identifier.remove' }>
) => {
  const context = { workspaceId: actor.workspaceId, actor: author, changeSet };
  try {
    if (change.kind === 'identifier.add')
      await addIdentifier(db, context, change.entity_id, change.system, change.identifier);
    else await removeIdentifier(db, context, change.entity_id, change.system, change.identifier);
  } catch (error) {
    // A removal that finds nothing is a stale request
    if (error instanceof ORPCError && error.code === 'NOT_FOUND') throw conflict(error.message);
    throw error;
  }
};

export const applyStructure = async (
  db: DatabaseAdapter,
  actor: Actor,
  anchor: string,
  changes: readonly StructuralChange[],
  changeSet: ChangeSetHandle,
  author: string = actor.userId
): Promise<StoredStructure> => {
  const context = { workspaceId: actor.workspaceId, actor: author, changeSet };
  const assets = new Set<string>();
  for (const change of changes) {
    if (change.entity_id !== anchor && change.kind !== 'asset.link') {
      throw invalid('The change must concern the record of the request');
    }
    found(await db.entities.getEntity(actor.workspaceId, change.entity_id), 'Entity not found');
    try {
      if ('category_id' in change) await applyCategory(db, context, change);
      else if ('source_id' in change) await applyRelation(db, context, change);
      else if (change.kind === 'catalog.set')
        await applyCatalog(db, actor, changeSet, author, change);
      else if (change.kind === 'identifier.add' || change.kind === 'identifier.remove')
        await applyIdentifier(db, actor, changeSet, author, change);
      else {
        await applyAsset(db, context, anchor, change);
        assets.add(change.entity_id);
      }
    } catch (error) {
      if (error instanceof LinkConflict) throw conflict(error.message);
      if (error instanceof LinkRefused) throw invalid(error.message);
      if (error instanceof RelationRuleError)
        throw error.kind === 'conflict' ? conflict(error.message) : invalid(error.message);
      throw error;
    }
  }
  if (assets.size > 0) await refreshCompletenessBelow(db, actor.workspaceId, [...assets]);
  const rows = await db.history.listChangeSet(actor.workspaceId, changeSet.id);
  const structural = rows.filter(row =>
    [
      'category',
      'category_override',
      'relation',
      'asset',
      'asset_hidden',
      'asset_alt',
      'catalog',
      'identifier'
    ].includes(row.kind)
  );
  const diffs = [...Map.groupBy(structural, row => row.entity_id)].flatMap(([entity_id, entries]) =>
    netChanges(entries).map(row => ({
      entity_id,
      kind: row.kind as StructuralDiff['kind'],
      target_key: row.target_key,
      before: row.old,
      after: row.new
    }))
  );
  return {
    changes: [...changes],
    diffs,
    entities: [
      ...new Set([anchor, ...changes.flatMap(targets), ...diffs.map(diff => diff.entity_id)])
    ]
  };
};

class Rehearsed extends Error {
  constructor(
    readonly structure: StoredStructure,
    readonly projection?: StructuralPreview
  ) {
    super('rehearsed');
  }
}

export const rehearseStructure = async (
  db: DatabaseAdapter,
  actor: Actor,
  anchor: string,
  changes: readonly StructuralChange[],
  project = false
) =>
  db.core.transaction(async tx => {
    try {
      return await tx.core.savepoint(async inner => {
        const changeSet = await openChangeSet(inner, {
          workspaceId: actor.workspaceId,
          actor: actor.userId
        });
        const structure = await applyStructure(inner, actor, anchor, changes, changeSet);
        const visible = project ? await visibleDiffs(inner, actor, structure.diffs) : undefined;
        const projection = visible
          ? {
              revision: structureRevision({ ...structure, diffs: visible }),
              diffs: visible,
              channel_categories: await listChannelCategories(inner, actor.workspaceId, anchor),
              categories: await recordCategories(inner, actor.workspaceId, anchor),
              excluded_categories: await excludedCategories(inner, actor.workspaceId, anchor),
              relations: await listEntityRelations(inner, actor.access, actor.workspaceId, anchor),
              assets: await listEntityAssets(
                inner,
                actor.workspaceId,
                anchor,
                await viewableLocales(inner, actor.access, actor.workspaceId, anchor)
              ),
              catalogs: await assortmentSettings(inner, actor.access, actor.workspaceId, anchor),
              identifiers: (
                await inner.externalIdentifiers.listForEntity(actor.workspaceId, anchor)
              ).map(({ system, id, created_at }) => ({
                system,
                id,
                created_at: created_at.toISOString()
              }))
            }
          : undefined;
        throw new Rehearsed(structure, projection);
      });
    } catch (error) {
      if (error instanceof Rehearsed)
        return { structure: error.structure, projection: error.projection };
      throw error;
    }
  });

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, canonical(entry)])
  );
};

const semanticState = (value: unknown) => {
  if (value === null || typeof value !== 'object') return value;
  const { asset_name: _name, label: _label, ...rest } = value as Record<string, unknown>;
  return rest;
};

export const structureRevision = (structure: StoredStructure) => {
  const diffs = structure.diffs
    .map(diff => ({
      entity_id: diff.entity_id,
      kind: diff.kind,
      target_key: diff.target_key,
      before: semanticState(diff.before),
      after: semanticState(diff.after)
    }))
    .sort(
      (a, b) =>
        a.entity_id.localeCompare(b.entity_id) ||
        a.kind.localeCompare(b.kind) ||
        a.target_key.localeCompare(b.target_key)
    );
  return createHash('sha256')
    .update(JSON.stringify(canonical(diffs)))
    .digest('hex');
};

export const sameStructure = (left: StoredStructure, right: StoredStructure) =>
  structureRevision(left) === structureRevision(right);

export const requireStructureRevision = async (
  db: DatabaseAdapter,
  actor: Actor,
  structure: StoredStructure | null,
  revision: string | undefined
) => {
  if (revision === undefined) return;
  const visible = structure ? await visibleDiffs(db, actor, structure.diffs) : [];
  if (!structure || structureRevision({ ...structure, diffs: visible }) !== revision) {
    throw conflict(
      'Structural changes have changed since preview. Refresh and review them before saving.'
    );
  }
};

export const visibleDiffs = async (db: DatabaseAdapter, actor: Actor, diffs: StructuralDiff[]) => {
  const result: StructuralDiff[] = [];
  for (const diff of diffs) {
    const locale = diff.kind === 'asset_alt' ? assetAltLocale(diff.target_key) : null;
    const right = await rightOnRecord(
      db,
      actor.access,
      actor.workspaceId,
      diff.entity_id,
      'data.view',
      locale === null ? undefined : { locale, catalog: '', channel: '', attributeGroups: [] }
    );
    if (right !== 'allowed') continue;
    const entityIds = [diff.entity_id];
    const state = (diff.after ?? diff.before) as Record<string, unknown> | null;
    if (diff.kind === 'relation' && state) {
      for (const id of [state['source_entity_id'], state['target_entity_id']]) {
        if (
          typeof id !== 'string' ||
          (await rightOnRecord(db, actor.access, actor.workspaceId, id, 'data.view')) !== 'allowed'
        )
          break;
        entityIds.push(id);
      }
      if (entityIds.length !== 3) continue;
    }
    const titles = await readTitles(
      db,
      actor.workspaceId,
      entityIds,
      await valueReachesOf(db, actor.access, actor.workspaceId, entityIds)
    );
    let label: string | undefined;
    if (
      (diff.kind === 'category' || diff.kind === 'category_override') &&
      (await db.categories.getCategory(actor.workspaceId, diff.target_key))
    ) {
      const ref = await categoryRef(db, actor.workspaceId, diff.target_key);
      const tree = await db.categories.getTree(actor.workspaceId, ref.tree_code);
      label = [tree?.label ?? ref.tree_code, ...ref.path].join(' › ');
    }
    if (diff.kind === 'catalog') {
      label =
        (await db.catalogs.getCatalog(actor.workspaceId, diff.target_key))?.label ??
        diff.target_key;
    }
    if (diff.kind === 'relation' && typeof state?.['type_code'] === 'string') {
      label =
        (await db.relations.getType(actor.workspaceId, state['type_code']))?.label ??
        state['type_code'];
    }
    if (diff.kind.startsWith('asset') && typeof state?.['asset_name'] === 'string')
      label = state['asset_name'];
    result.push({
      ...diff,
      ...(label === undefined ? {} : { label }),
      record_title: titles.get(diff.entity_id) ?? diff.entity_id,
      ...(entityIds.length === 3
        ? {
            source_title: titles.get(entityIds[1]!) ?? entityIds[1]!,
            target_title: titles.get(entityIds[2]!) ?? entityIds[2]!
          }
        : {})
    });
  }
  return result;
};
