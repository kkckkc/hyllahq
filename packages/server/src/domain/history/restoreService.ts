import type { DatabaseAdapter } from '../../db/database';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { placementRefusal } from '../categories/categorizable';
import { linkRefusal, removeLink, setAlt } from '../assets/assetLinkService';
import {
  channelsOf,
  recordChannelChange,
  recordHiddenChange,
  recordLinkChange
} from '../assets/assetLinkHistory';
import { assignCategory, removeCategory } from '../categories/classificationService';
import { criterionFor, settleRecord } from '../catalogs/catalogRules';
import type { CatalogDb } from '../catalogs/db/catalogsDatabase';
import { changeOverride, settleMembership } from '../categories/smartCategories';
import type { AssetLinkDb } from '../assets/db/assetLinksDatabase';
import {
  IdentifierTypeError,
  requireIdentifierType
} from '../externalIdentifiers/identifierService';
import { recordEntityEvent } from '../entities/entityAudit';
import { rolesOfEntity } from '../entities/typeAssetRoles';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { rootOf } from '../workspace/recordAccess';
import type { RelationDb } from '../relations/db/relationsDatabase';
import { RelationRuleError, requireAllowedRelation } from '../relations/relationService';
import { validateRelationData } from '../relations/relationRules';
import { recordRelationChange } from '../relations/relationHistory';
import type { CandidateState } from '../values/db/valuesDatabase';
import {
  applyCatalogRules,
  rebuildProjection,
  removeValue,
  setValue,
  subtree,
  type ValueAddress,
  type WriteContext
} from '../values/valueService';
import {
  netChanges,
  openChangeSet,
  parseValueTargetKey,
  recordChanges,
  type ChangeSetHandle
} from './historyService';
import { onArchived } from '../listings/onArchived';

export class RestoreError extends Error {}

type Net = ReturnType<typeof netChanges>[number];

type Context = {
  workspaceId: string;
  actor: string;
  token?: string | null;
  source?: string;
};

/** Past the last version, for reading all changes since one. */
export const NEWEST = Number.MAX_SAFE_INTEGER;

// Remove links before recreating them so a link can reuse the same asset and role, and a relation
// the same two records.
// Apply alt text after the links are in their target state.
const restoreOrder = (change: Net) => {
  if ((change.kind === 'asset' || change.kind === 'relation') && change.old === null) return 0;
  if (change.kind === 'asset_alt') return 2;
  // The criteria of a smart category see the values as they are restored
  if (change.kind === 'category' || change.kind === 'category_override') return 3;
  return 1;
};

/** A value candidate as history keeps it; null when there was none. */
export type ValueState = { state: CandidateState; value: unknown };

/** Puts a candidate back as history says it was. */
export const restoreValue = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  state: ValueState | null
) => {
  if (state === null) return removeValue(tx, context, address);
  return setValue(tx, context, address, state.value, {
    state: state.state,
    allowAxis: true,
    enforceOwnership: false
  });
};

/** Applies what a net change says the target looked like before, for the kinds besides fields. */
const restoreOther = async (
  tx: DatabaseAdapter,
  context: Context & { changeSet: ChangeSetHandle },
  entityId: string,
  change: Net,
  /** Whether only this change is restored, and not a whole version. */
  single: boolean
) => {
  const { workspaceId } = context;
  const old = change.old as Record<string, unknown> | null;
  switch (change.kind) {
    case 'value': {
      const address = { entityId, ...parseValueTargetKey(change.target_key) };
      await restoreValue(tx, context, address, old as ValueState | null);
      return;
    }
    case 'relation': {
      const current = await tx.relations.getRelation(workspaceId, change.target_key);
      if (old === null) {
        if (current) {
          await tx.relations.deleteRelation(workspaceId, current.id);
          await recordRelationChange(tx, context, current, undefined);
        }
        return;
      }
      const state = old as Pick<
        RelationDb,
        'type_code' | 'source_entity_id' | 'target_entity_id' | 'data' | 'sort_order'
      >;
      // The type can have changed since the version, and what it holds now has to fit it
      const type = await tx.relations.getTypeForUse(workspaceId, state.type_code);
      if (!type) throw new RestoreError(`Relation type '${state.type_code}' no longer exists`);
      if (current) {
        const refusal = validateRelationData(type.fields, state.data);
        if (refusal !== null) throw new RestoreError(refusal);
        const updated = {
          ...current,
          data: state.data,
          sort_order: state.sort_order
        };
        await tx.relations.updateRelation(updated);
        await recordRelationChange(tx, context, current, updated);
        return;
      }
      for (const id of [state.source_entity_id, state.target_entity_id]) {
        if (!(await tx.entities.getEntity(workspaceId, id))) {
          throw new RestoreError('A record the relation pointed to no longer exists');
        }
      }
      try {
        await requireAllowedRelation(tx, workspaceId, type, {
          source_id: state.source_entity_id,
          target_id: state.target_entity_id,
          data: state.data
        });
      } catch (error) {
        if (error instanceof RelationRuleError) throw new RestoreError(error.message);
        throw error;
      }
      const recreated: RelationDb = {
        ...state,
        workspace_id: workspaceId,
        id: change.target_key,
        created_at: new Date()
      };
      await tx.relations.createRelation(recreated);
      await recordRelationChange(tx, context, undefined, recreated);
      return;
    }
    case 'asset': {
      const current = await tx.assetLinks.getLink(workspaceId, change.target_key);
      if (old === null) {
        if (current) await removeLink(tx, context, current);
        return;
      }
      const state = old as {
        asset_id: string;
        role: string;
        sort_order: number;
        /** Missing from versions written before channels were part of history. */
        channels?: string[];
      };
      if (!(await tx.assetLinks.getRole(workspaceId, state.role))) {
        throw new RestoreError(`The asset role '${state.role}' no longer exists`);
      }
      // A link that is there stays as it is; one in another role or of another asset is a new one
      if (current?.role_code !== state.role || current.asset_id !== state.asset_id) {
        const asset = await tx.assets.getAsset(workspaceId, state.asset_id);
        const refusal =
          asset &&
          linkRefusal(await rolesOfEntity(tx, workspaceId, entityId), state.role, asset.kind);
        if (refusal) throw new RestoreError(refusal);
      }
      for (const code of state.channels ?? []) {
        if (!(await tx.locales.getChannel(workspaceId, code))) {
          throw new RestoreError(`Channel '${code}' no longer exists`);
        }
      }
      if (current) {
        // A duplicate merge may have moved the link to another asset since the version
        const reattached = current.asset_id !== state.asset_id;
        if (reattached && !(await tx.assets.getAsset(workspaceId, state.asset_id))) {
          throw new RestoreError('An asset the record was linked to no longer exists');
        }
        const updated = {
          ...current,
          asset_id: state.asset_id,
          role_code: state.role,
          sort_order: state.sort_order
        };
        if (reattached) {
          await tx.assetLinks.setLinkAsset(workspaceId, current.id, state.asset_id);
        }
        await tx.assetLinks.updateLink(updated);
        await recordLinkChange(tx, context, current, updated);
        if (state.channels) {
          const before = await channelsOf(tx, updated);
          await tx.assetDelivery.setLinkChannels(workspaceId, updated.id, state.channels);
          await recordChannelChange(tx, context, updated, before, state.channels);
        }
        return;
      }
      // Recreating it as if it had no limit could send the asset to channels it was kept from
      if (!state.channels) {
        throw new RestoreError(
          'The version is from before channel limits were kept in history, so which channels a removed asset link went to is unknown'
        );
      }
      if (!(await tx.assets.getAsset(workspaceId, state.asset_id))) {
        throw new RestoreError('An asset the record was linked to no longer exists');
      }
      const recreated: AssetLinkDb = {
        workspace_id: workspaceId,
        id: change.target_key,
        entity_id: entityId,
        asset_id: state.asset_id,
        role_code: state.role,
        sort_order: state.sort_order,
        created_by: context.actor,
        created_at: new Date()
      };
      await tx.assetLinks.createLink(recreated);
      await tx.assetDelivery.setLinkChannels(workspaceId, recreated.id, state.channels);
      await recordLinkChange(tx, context, undefined, recreated);
      return;
    }
    case 'asset_hidden': {
      const link = await tx.assetLinks.getLink(workspaceId, change.target_key);
      if (old === null) {
        if (link && (await tx.assetLinks.show(workspaceId, entityId, link.id))) {
          await recordHiddenChange(tx, context, entityId, link, false);
        }
        return;
      }
      if (!link) throw new RestoreError('An asset link the record hid no longer exists');
      await tx.assetLinks.hide(workspaceId, entityId, link.id, new Date());
      await recordHiddenChange(tx, context, entityId, link, true);
      return;
    }
    case 'asset_alt': {
      const [linkId = '', locale = ''] = change.target_key.split('|');
      const link = await tx.assetLinks.getLink(workspaceId, linkId);
      if (!link) {
        // Removing the link already cleared and recorded its alt text.
        if (old === null) return;
        throw new RestoreError('An asset link the alt text belonged to no longer exists');
      }
      const state = old as { text: string } | null;
      if (state !== null && !(await tx.locales.getLocale(workspaceId, locale))) {
        throw new RestoreError(`Locale '${locale}' no longer exists`);
      }
      await setAlt(tx, context, link, locale, state?.text ?? null);
      return;
    }
    case 'category': {
      const category = await tx.categories.getCategory(workspaceId, change.target_key);
      if (old && !category) throw new RestoreError(`Category '${old['code']}' no longer exists`);
      if (category !== null && category.rule !== null) {
        // A version is restored with its overrides, and the criteria decide the rest. Asking for
        // this one placement back is a decision about it, like adding or removing it by hand
        const placed = (await tx.categories.listForEntity(workspaceId, entityId)).some(
          existing => existing.id === category.id
        );
        if (!single) await settleMembership(tx, context, entityId, category);
        else if (old) await assignCategory(tx, context, entityId, category);
        else if (placed) await removeCategory(tx, context, entityId, category.id);
        return;
      }
      if (old) {
        const refusal = await placementRefusal(tx, workspaceId, entityId);
        if (refusal !== null) throw new RestoreError(refusal);
        await tx.categories.addToCategory(workspaceId, entityId, change.target_key, new Date());
      } else await tx.categories.removeFromCategory(workspaceId, entityId, change.target_key);
      await recordChanges(tx, context, [
        {
          entityId,
          kind: 'category',
          targetKey: change.target_key,
          old: change.new,
          new: change.old
        }
      ]);
      return;
    }
    case 'category_override': {
      const category = await tx.categories.getCategory(workspaceId, change.target_key);
      if (old && !category) throw new RestoreError(`Category '${old['code']}' no longer exists`);
      // A category that is manual by now has no criteria to override
      if (category === null || category.rule === null) return;
      const kind = (old as { override: 'pin' | 'exclude' } | null)?.override ?? null;
      if (kind === 'pin') {
        const refusal = await placementRefusal(tx, workspaceId, entityId);
        if (refusal !== null) throw new RestoreError(refusal);
      }
      await changeOverride(tx, context, entityId, category, kind);
      await settleMembership(tx, context, entityId, category);
      return;
    }
    case 'identifier': {
      const [system = '', identifier = ''] = change.target_key.split('|');
      if (old) {
        const entity = await tx.entities.getEntity(workspaceId, entityId);
        if (entity === null) throw new RestoreError('The record no longer exists');
        try {
          await requireIdentifierType(tx, workspaceId, entity.entity_type_id, system, identifier);
        } catch (error) {
          if (error instanceof IdentifierTypeError) throw new RestoreError(error.message);
          throw error;
        }
        await tx.externalIdentifiers.add({
          workspace_id: workspaceId,
          system,
          id: identifier,
          entity_id: entityId,
          created_at: new Date()
        });
      } else {
        await tx.externalIdentifiers.remove(workspaceId, entityId, system, identifier);
      }
      await recordChanges(tx, context, [
        {
          entityId,
          kind: 'identifier',
          targetKey: change.target_key,
          old: change.new,
          new: change.old
        }
      ]);
      return;
    }
    default:
      return;
  }
};

/**
 * What to set by hand to return the catalogs of a record to what they were, and the catalogs whose
 * conditions then decide. Where conditions apply, a version is restored with what was set by hand;
 * asking for one change of theirs back is a decision about the record, like setting it by hand.
 */
const planCatalogs = async (
  tx: DatabaseAdapter,
  entity: EntityDb,
  changes: readonly Net[],
  single: boolean
) => {
  const settings: { code: string; included: boolean | null }[] = [];
  const settled: CatalogDb[] = [];
  if (changes.length === 0) return { settings, settled };
  const workspace = entity.workspace_id;
  const current = new Map(
    (await tx.catalogs.listOverrides(workspace, [entity.id])).map(row => [row.catalog_code, row])
  );
  for (const { target_key: code, old } of changes) {
    const catalog = await tx.catalogs.getCatalog(workspace, code);
    if (catalog === null) {
      if (old !== null && old !== 'rule') {
        throw new RestoreError(`Catalog '${code}' no longer exists`);
      }
      continue;
    }
    const row = current.get(code);
    if (typeof old === 'boolean') settings.push({ code, included: old });
    else if (criterionFor(catalog, entity) === undefined) {
      // Filled by hand by now, where the records that conditions had placed count as added
      settings.push({ code, included: old === 'rule' ? true : null });
    } else if (single && old === null && row?.by_rule) settings.push({ code, included: false });
    else if (single && old === 'rule' && row === undefined) settings.push({ code, included: true });
    else {
      if (row !== undefined && !row.by_rule) settings.push({ code, included: null });
      settled.push(catalog);
    }
  }
  return { settings, settled };
};

/**
 * Returns a record to its state as of a version by writing the difference as a new version. The
 * whole restore is one change set, labelled with the version it returns to. Returns the sequence
 * of the new version, or null when the record already is as it was. Run in a transaction.
 * With `target` only that is returned to what it was, and everything else is left.
 * `authorizeValue` throws for a value the caller may not change, before anything is written.
 */
export const restoreEntity = async (
  tx: DatabaseAdapter,
  context: Context,
  entityId: string,
  sequence: number,
  authorizeValue?: (target: ReturnType<typeof parseValueTargetKey>) => Promise<void>,
  authorizeCatalog?: (code: string) => Promise<void>,
  authorizeRecord?: (id: string) => Promise<void>,
  target?: Pick<Net, 'kind' | 'target_key'>
) => {
  const { workspaceId } = context;
  const entity = await tx.entities.getEntity(workspaceId, entityId);
  if (!entity) throw new RestoreError('Entity not found');
  await tx.catalogs.lockAssortment(workspaceId, (await rootOf(tx, entity)).id);

  const merges = await tx.merges.listMergedInto(workspaceId, entityId);
  if (merges.some(merge => merge.sequence > sequence)) {
    throw new RestoreError(
      'Another record has been merged into this one since that version, which a restore cannot undo'
    );
  }

  // A conflict decision is not part of the state of the record, so there is nothing to undo
  const net = netChanges(
    await tx.history.listChangesBetween(workspaceId, entityId, sequence, NEWEST)
  ).filter(
    change =>
      change.kind !== 'conflict' &&
      (target === undefined ||
        (change.kind === target.kind && change.target_key === target.target_key))
  );
  if (net.length === 0) return null;
  if (authorizeValue) {
    for (const change of net) {
      if (change.kind === 'value') await authorizeValue(parseValueTargetKey(change.target_key));
    }
  }

  const fields = net.filter(change => change.kind === 'field');
  if (fields.some(change => change.target_key === 'entity_type_id' && change.old === null)) {
    throw new RestoreError('The version is from before the record was created');
  }
  const updated: EntityDb = { ...entity };
  for (const change of fields) {
    if (change.target_key === 'family_id' || change.target_key === 'status') {
      Object.assign(updated, { [change.target_key]: change.old });
    } else {
      throw new RestoreError(
        `The record has since been moved or restructured (${change.target_key}), which a restore cannot undo`
      );
    }
  }
  if (updated.family_id !== entity.family_id && entity.variant_definition_id !== null) {
    throw new RestoreError('The family of a tree with a variant definition cannot be changed');
  }

  if (
    authorizeRecord &&
    (updated.family_id !== entity.family_id ||
      (updated.status === 'archived' && entity.status !== 'archived'))
  ) {
    for (const id of await subtree(tx, workspaceId, entityId)) await authorizeRecord(id);
  }

  const changeSet = await openChangeSet(tx, {
    workspaceId,
    actor: context.actor,
    token: context.token ?? null,
    source: context.source ?? 'ui',
    message: target ? `Restored one value from version ${sequence}` : `Restored version ${sequence}`
  });
  const scoped = { ...context, changeSet };

  const { settings, settled } = await planCatalogs(
    tx,
    entity,
    net.filter(change => change.kind === 'catalog'),
    target !== undefined
  );
  if (fields.length > 0 || settings.length > 0) {
    const before = await tx.catalogs.listOverrides(workspaceId, [entityId]);
    for (const { code, included } of settings) {
      await authorizeCatalog?.(code);
      await tx.catalogs.setOverride(workspaceId, entityId, code, included);
    }
    const after = await tx.catalogs.listOverrides(workspaceId, [entityId]);
    if (fields.length > 0) {
      updated.updated_at = new Date();
      await tx.entities.updateEntity(updated);
      if (updated.status === 'archived' && entity.status !== 'archived') {
        await onArchived(tx, workspaceId, entityId, context.actor);
      }
    }
    await recordEntityEvent(tx, scoped, 'update', entity, updated, {
      before: before.filter(row => row.included).map(row => row.catalog_code),
      after: after.filter(row => row.included).map(row => row.catalog_code),
      overridesBefore: before,
      overridesAfter: after
    });
    if (updated.family_id !== entity.family_id) {
      for (const id of await subtree(tx, workspaceId, entityId)) {
        await rebuildProjection(tx, workspaceId, id);
      }
    }
  }

  for (const change of net.sort((a, b) => restoreOrder(a) - restoreOrder(b))) {
    if (change.kind !== 'field' && change.kind !== 'catalog') {
      await restoreOther(tx, scoped, entityId, change, target !== undefined);
    }
  }
  // Last, as conditions look at what was restored
  for (const catalog of settled) await settleRecord(tx, scoped, updated, catalog);
  if (settings.length > 0) {
    await applyCatalogRules(tx, scoped, (await rootOf(tx, updated)).id);
  }
  // What a channel is delivered counts towards its rules, for the record and below it
  if (net.some(change => ['asset', 'asset_hidden', 'asset_alt'].includes(change.kind))) {
    await refreshCompletenessBelow(tx, workspaceId, [entityId]);
  }
  return changeSet.sequence;
};
