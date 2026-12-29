import { markRuleProposalsStale } from '../rules/markProposalsStale';
import { isDeferred } from '../../utils/deferredRefresh';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { type AttributeDefinition, parseAttributeValue } from '../attributes/attributeValues';
import type { DatabaseAdapter } from '../../db/database';
import { attributeIdsOf, loadAttributeSetModel } from '../entities/attributeSets';
import type {
  CandidateKey,
  CandidateState,
  ResolvedValues,
  ValueCandidateDb,
  ValueChangeDb
} from './db/valuesDatabase';
import { ownerLevel } from '../variants/db/variantsDatabase';
import {
  openChangeSet,
  recordHistory,
  valueTargetKey,
  type ChangeSetHandle
} from '../history/historyService';
import { conflictRevision } from '../conflicts/conflictRevision';
import {
  notReviewed,
  type OverrideReview,
  ownWinner,
  replacedValue,
  reviewOf
} from './overrideReview';
import { resolveValue } from './resolveValue';
import { searchValuesOf } from './searchValues';
import {
  effectiveCatalog,
  loadCatalogOf,
  sameScope,
  scopeKey,
  scopeOfAddress,
  sourceScope,
  type ValueScope
} from './valueScope';
import { findServerAttributeType } from '../attributes/serverAttributeTypes';
import {
  reconcileRule,
  runAllRules,
  runCatalogRules,
  runRules,
  type UnitTrace,
  type ValueFunctions
} from '../rules/runRules';
import type { PrecedenceOutcome } from '@hyllahq/api-types/valuesContract';
import {
  type EffectivePolicy,
  effectivePolicy,
  isRuleSource,
  isUpstreamSource,
  mayWrite,
  ownerOf,
  UI_SOURCE
} from '@hyllahq/api-types/attributeOwnership';
import type { ConflictDb } from '../conflicts/db/conflictsDatabase';
import { policiesByAttribute, policyOf } from '../attributes/attributePolicy';
import { refreshCompleteness } from '../completeness/completenessService';
import { markQualityStale } from '../quality/markStale';
import { markReadinessStale, markSameValueStale } from '../readiness/markStale';
import { rememberTranslation } from '../translationMemory/remember';

export class ValueError extends Error {}
export class ValueRevisionError extends Error {}

/** The attribute's ownership policy does not let the source write it. */
export class OwnershipError extends ValueError {}

/** Whether an error refuses a value, as opposed to a failure of the system. */
export const isValueRefusal = (error: Error) =>
  error instanceof ValueError || error instanceof AttributeValueError;

/**
 * Only the sources the policy that applies to an attribute lists may write it: its own, its
 * group's or the default. Removing a source's own value is always allowed, so a hand edit over an
 * upstream value can be taken back.
 */
export const checkOwnership = (
  attribute: { code: string },
  policy: Pick<EffectivePolicy, 'sources'>,
  source: string
) => {
  if (!mayWrite(policy.sources, source)) {
    throw new OwnershipError(
      `Attribute '${attribute.code}' is owned by ${ownerOf(policy.sources)}; ${source} may not write it`
    );
  }
};

/** The locales to try after `locale`. By default they come from the locale tables. */
export type LocaleFallbacks = (locale: string) => readonly string[];

type Options = {
  fallbacks?: LocaleFallbacks;
  /** False when the caller marks the readiness of the whole workspace itself. */
  markReadiness?: boolean;
};

export type WriteContext = {
  workspaceId: string;
  /** The user who writes; with `token`, `job` and `rawRef` it is the provenance of the value */
  actor?: string | null;
  /** The API token the value is written through */
  token?: string | null;
  job?: string | null;
  /** Where in the upstream input the value was read, for example a file row and column */
  rawRef?: string | null;
  /** The source of the change set; defaults to the value's source */
  changeSource?: string;
  message?: string | null;
  /** Records under this change set instead of opening one, so a request is one version */
  changeSet?: ChangeSetHandle;
  /**
   * Without `changeSet`: gives the change set to record under, called only when something
   * changes, so that work which changes nothing leaves no empty version
   */
  lazyChangeSet?: (db: DatabaseAdapter) => Promise<ChangeSetHandle>;
  /** Requires this value revision. Roll back the write if the revision check throws. */
  expectedSequence?: number;
  /**
   * Collects the records whose projection a write leaves stale, for a caller that writes several
   * values: it rebuilds each of them once, in the same transaction, instead of after every value
   */
  staleRecords?: Set<string>;
  /** Set while rules write: their run goes on with the rules that read what changed */
  byRules?: true;
  /** Set when a value a rule proposed is approved, which runs the rules that read it */
  approved?: true;
};

export type ValueAddress = {
  entityId: string;
  attributeId: string;
  /** Defaults to `''`, not localised */
  locale?: string;
  /** Defaults to `''`, not specific to a catalog */
  catalog?: string;
  /** Defaults to `''`, not channel specific */
  channel?: string;
  source: string;
};

export const keyOf = (workspaceId: string, address: ValueAddress): CandidateKey => ({
  workspace_id: workspaceId,
  entity_id: address.entityId,
  attribute_id: address.attributeId,
  ...scopeOfAddress(address),
  source: address.source
});

/**
 * The attributes the family of an entity allows: its base groups and the groups of the family,
 * without those it or its type hides. Values for other attributes stay stored but are dormant, which is
 * how a family change or hiding an attribute keeps them.
 */
export const familyAttributeIds = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string
) => {
  const entity = await db.entities.getEntity(workspaceId, entityId);
  if (!entity) throw new ValueError('Entity not found');
  return new Set(
    attributeIdsOf(
      await loadAttributeSetModel(db, workspaceId),
      entity.entity_type_id,
      entity.family_id
    )
  );
};

/** The entity followed by its ancestors. */
export const entityChain = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const chain: string[] = [];
  let current: string | null = entityId;
  while (current !== null) {
    if (chain.includes(current)) throw new ValueError('The entity tree has a cycle');
    const entity = await db.entities.getEntity(workspaceId, current);
    if (!entity) throw new ValueError('Entity not found');
    chain.push(entity.id);
    current = entity.parent_id;
  }
  return chain;
};

/**
 * A message when another record already holds the value of a unique attribute. A variant may
 * repeat what its ancestors hold, since it only overrides what it inherits.
 */
export const uniqueConflict = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: { id: string; type: string; config: unknown },
  address: { entityId: string } & Partial<ValueScope>,
  value: unknown
) => {
  const unique = (attribute.config as { unique?: boolean }).unique === true;
  if (!unique || (attribute.type !== 'text' && attribute.type !== 'number')) return null;
  const holders = await db.values.listEntityIdsWithValue(
    workspaceId,
    attribute.id,
    scopeOfAddress(address),
    value
  );
  const own = new Set(await entityChain(db, workspaceId, address.entityId));
  return holders.some(id => !own.has(id)) ? 'Another record already has this value' : null;
};

/** The entity and everything below it. */
export const subtree = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const ids = [entityId];
  for (let index = 0; index < ids.length; index++) {
    const children = await db.entities.listEntities(workspaceId, {
      parent_id: ids[index]
    });
    ids.push(...children.map(child => child.id));
  }
  return ids;
};

/** The locales of the workspace, whose fallbacks `resolveValue` follows, unless the caller brings its own. */
const localesOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  override: LocaleFallbacks | undefined
) => (override ? [] : await db.locales.listLocales(workspaceId));

const withSources = (policy: EffectivePolicy | undefined) =>
  policy ? { sources: policy.sources } : {};

/** What resolution of one entity reads: its chain and the active candidates of its family. */
const projectionInput = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const chain = await entityChain(db, workspaceId, entityId);
  return {
    chain,
    policies: await policiesByAttribute(db, workspaceId),
    candidates: (await db.values.listCandidates(workspaceId, chain)).filter(
      candidate => candidate.state === 'active'
    )
  };
};

/**
 * What is shown for one entity from the candidates on it and its ancestors. With `readable`, only
 * those values take part, so it is what a limited reader is shown.
 */
export const projectValues = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  {
    fallbacks: override,
    readable,
    input
  }: Options & {
    readable?: (attributeId: string, locale: string) => boolean;
    /** Already loaded, so that it is not loaded twice. */
    input?: Awaited<ReturnType<typeof projectionInput>>;
  } = {}
) => {
  const locales = await localesOf(db, workspaceId, override);
  const {
    chain,
    policies,
    candidates: all
  } = input ?? (await projectionInput(db, workspaceId, entityId));
  const allowed = await familyAttributeIds(db, workspaceId, entityId);
  const candidates = all.filter(
    candidate =>
      allowed.has(candidate.attribute_id) &&
      (readable?.(candidate.attribute_id, candidate.locale) ?? true)
  );

  const addresses = new Map<string, { attribute: string; scope: ValueScope }>();
  for (const candidate of candidates) {
    const { locale, catalog, channel } = candidate;
    addresses.set(`${candidate.attribute_id}|${scopeKey(candidate)}`, {
      attribute: candidate.attribute_id,
      scope: { locale, catalog, channel }
    });
  }
  const catalogOf = await loadCatalogOf(db, workspaceId);

  const resolved: ResolvedValues = {};
  for (const { attribute, scope } of addresses.values()) {
    const result = resolveValue({
      chain,
      candidates: candidates.filter(candidate => candidate.attribute_id === attribute),
      locale: scope.locale,
      catalog: catalogOf(scope),
      channel: scope.channel,
      locales,
      ...(override ? { fallbacks: override(scope.locale) } : {}),
      ...withSources(policies.get(attribute))
    });
    if (result) {
      resolved[attribute] = {
        ...resolved[attribute],
        [scopeKey(scope)]: result.value
      };
    }
  }

  return resolved;
};

/** Stores what searches find one entity by. */
const indexValues = (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  { chain, policies, candidates }: Awaited<ReturnType<typeof projectionInput>>
) =>
  // Dormant values are indexed too: whether a family allows one is asked when searching
  db.values.replaceSearchValues(
    workspaceId,
    entityId,
    chain.at(-1)!,
    searchValuesOf(entityId, candidates, attribute => ({
      ...withSources(policies.get(attribute)),
      type: policies.get(attribute)?.type
    }))
  );

/**
 * Indexes the rich text from before it was found by what is read. Run when the server starts; what
 * has been indexed is not looked at again. Returns of how many entities it was.
 */
export const backfillRichTextSearch = async (db: DatabaseAdapter) => {
  const entities = await db.values.listUnindexedRichText();
  for (const { workspace_id, entity_id } of entities) {
    // One at a time, so that a value written meanwhile is not replaced by what was read before it
    await db.core.transaction(async tx =>
      indexValues(tx, workspace_id, entity_id, await projectionInput(tx, workspace_id, entity_id))
    );
  }
  return entities.length;
};

/** Rebuilds what is stored as shown for one entity. */
export const rebuildProjection = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  options: Options = {}
) => {
  const input = await projectionInput(db, workspaceId, entityId);
  const resolved = await projectValues(db, workspaceId, entityId, { ...options, input });
  await db.values.setResolved(workspaceId, entityId, resolved);
  await indexValues(db, workspaceId, entityId, input);
  await db.values.refreshOutdatedTranslations(workspaceId, input.chain);
  await refreshCompleteness(db, workspaceId, entityId, undefined, options.markReadiness);
  return resolved;
};

/**
 * Rebuilds the projection of every entity that holds or inherits a value of one of the attributes,
 * or only of those of an entity type or family.
 */
export const rebuildAttributeProjections = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attributeIds: readonly string[],
  only: { entityTypeId?: string; familyId?: string } = {}
) => {
  const ids = new Set<string>();
  for (const attributeId of attributeIds) {
    for (const holder of await db.values.listAttributeEntityIds(workspaceId, attributeId)) {
      if (ids.has(holder)) continue;
      if (only.entityTypeId !== undefined) {
        const entity = await db.entities.getEntity(workspaceId, holder);
        if (entity?.entity_type_id !== only.entityTypeId) continue;
      }
      for (const id of await subtree(db, workspaceId, holder)) {
        // A variant can have another family than the record it inherits from
        if (only.familyId !== undefined) {
          const entity = await db.entities.getEntity(workspaceId, id);
          if (entity?.family_id !== only.familyId) continue;
        }
        ids.add(id);
      }
    }
  }
  for (const id of ids) await rebuildProjection(db, workspaceId, id);
};

/** Rebuilds the projection of every entity in the workspace. */
export const rebuildAllProjections = async (
  db: DatabaseAdapter,
  workspaceId: string,
  options: Options = {}
) => {
  if (isDeferred('projections')) return;
  await db.values.deleteAllResolved(workspaceId);
  for (const entity of await db.entities.listEntities(workspaceId, {})) {
    await rebuildProjection(db, workspaceId, entity.id, { ...options, markReadiness: false });
  }
  await markReadinessStale(db, workspaceId);
};

/**
 * Keeps the conflicts at an address in step with a change to one of its candidates. An upstream
 * source that changes its value to one other than the active value set by hand opens a conflict,
 * or updates the open one, so the hand edit is never overwritten unseen. A hand edit keeps the
 * conflicts it is still in up to date. A conflict that no longer holds, because the values agree
 * or one of them is gone or set aside, is closed as superseded.
 */
const syncConflicts = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  key: CandidateKey,
  previous: ValueCandidateDb | null,
  updated: ValueCandidateDb | null
) => {
  if (key.source !== UI_SOURCE && !isUpstreamSource(key.source)) return;
  const address = {
    workspace_id: key.workspace_id,
    entity_id: key.entity_id,
    attribute_id: key.attribute_id,
    locale: key.locale,
    catalog: key.catalog,
    channel: key.channel
  };
  const now = new Date();
  const active = (candidate: ValueCandidateDb | null) =>
    candidate?.state === 'active' ? candidate : null;
  const open = await tx.conflicts.listOpenAt(address);
  const supersede = (conflict: ConflictDb) =>
    tx.conflicts.closeConflict(key.workspace_id, conflict.id, 'superseded', null, now);

  if (key.source === UI_SOURCE) {
    const manual = active(updated);
    for (const conflict of open) {
      const upstream = active(
        await tx.values.getCandidate({ ...address, source: conflict.source })
      );
      if (manual && upstream && !isDeepStrictEqual(manual.value, upstream.value)) {
        await tx.conflicts.upsertOpen({
          ...conflict,
          manual_value: manual.value,
          updated_at: now
        });
      } else {
        await supersede(conflict);
      }
    }
    return;
  }

  const current = open.find(conflict => conflict.source === key.source);
  const upstream = active(updated);
  const manual = active(await tx.values.getCandidate({ ...address, source: UI_SOURCE }));
  if (!upstream || !manual || isDeepStrictEqual(manual.value, upstream.value)) {
    if (current) await supersede(current);
    return;
  }
  // Only a change from upstream is news; the same value written again leaves things as they are
  const changed = active(previous) === null || !isDeepStrictEqual(previous?.value, upstream.value);
  if (!changed && !current) return;
  await tx.conflicts.upsertOpen({
    id: randomUUID(),
    ...address,
    source: key.source,
    manual_value: manual.value,
    upstream_value: upstream.value,
    job: changed ? (context.job ?? null) : (current?.job ?? null),
    status: 'open',
    resolved_by: null,
    resolved_at: null,
    created_at: now,
    updated_at: now
  });
};

type CandidateSnapshot = Pick<ValueCandidateDb, 'state' | 'value'>;

/** Records a candidate change for value consumers and record history in the caller's transaction. */
export const recordValueChange = async (
  tx: DatabaseAdapter,
  changeSet: ChangeSetHandle,
  key: CandidateKey,
  previous: CandidateSnapshot | null,
  updated: CandidateSnapshot | null
) => {
  const change: ValueChangeDb = {
    change_set_id: changeSet.id,
    ordinal: changeSet.nextOrdinal(),
    entity_id: key.entity_id,
    attribute_id: key.attribute_id,
    locale: key.locale,
    catalog: key.catalog,
    channel: key.channel,
    source: key.source,
    old_state: previous?.state ?? null,
    new_state: updated?.state ?? null,
    old_value: previous?.value ?? null,
    new_value: updated?.value ?? null
  };
  await tx.values.insertValueChanges([change]);
  const snapshot = (candidate: CandidateSnapshot | null) =>
    candidate && { state: candidate.state, value: candidate.value };
  await recordHistory(tx, changeSet, [
    {
      entityId: key.entity_id,
      kind: 'value',
      targetKey: valueTargetKey({
        attributeId: key.attribute_id,
        locale: key.locale,
        catalog: key.catalog,
        channel: key.channel,
        source: key.source
      }),
      old: snapshot(previous),
      new: snapshot(updated)
    }
  ]);
};

/** How the rules write: as the system, within the version of what made them run. */
const ruleContext = (context: WriteContext, changeSet = context.changeSet): WriteContext => ({
  workspaceId: context.workspaceId,
  byRules: true,
  job: context.job ?? null,
  ...(changeSet ? { changeSet } : {}),
  ...(context.lazyChangeSet ? { lazyChangeSet: context.lazyChangeSet } : {}),
  ...(context.staleRecords ? { staleRecords: context.staleRecords } : {})
});

/**
 * Applies one change to a candidate: records it in a change set, in the same transaction, and
 * refreshes the projection of the entity and of everything that inherits from it.
 */
const applyChange = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  options: Options,
  next: (previous: ValueCandidateDb | null) => ValueCandidateDb | null
) =>
  db.core.transaction(async tx => {
    const key = keyOf(context.workspaceId, address);
    const previous = await tx.values.getCandidate(key);
    const written = next(previous);
    // A review is of the value as it was: it goes when the value changes, not when it is sent again
    const unchanged =
      written !== null &&
      previous !== null &&
      written.state === previous.state &&
      isDeepStrictEqual(written.value, previous.value);
    const updated = written && {
      ...written,
      reviewed_by: unchanged ? previous.reviewed_by : null,
      reviewed_at: unchanged ? previous.reviewed_at : null,
      reviewed_over: unchanged ? previous.reviewed_over : null
    };

    if (updated) await tx.values.upsertCandidate(updated);
    else if (previous) await tx.values.deleteCandidate(key);

    // The mutation locks the candidate, including the key of a recreated value. Check before
    // recording our own revision so a concurrent edit that committed while we waited is visible.
    if (
      context.expectedSequence !== undefined &&
      (await tx.values.latestCandidateChangeSequence(key)) !== context.expectedSequence
    ) {
      throw new ValueRevisionError('The value revision changed');
    }
    if (previous === null && updated === null) return false;
    // What was suspicious about the value may no longer hold; the next scan finds it again if so
    await tx.anomalies.deleteForValue(context.workspaceId, key.entity_id, key.attribute_id);
    await syncConflicts(tx, context, key, previous, updated);

    const changeSet =
      context.changeSet ??
      (await context.lazyChangeSet?.(tx)) ??
      (await openChangeSet(tx, {
        workspaceId: context.workspaceId,
        actor: context.actor ?? null,
        token: context.token ?? null,
        job: context.job ?? null,
        source: context.changeSource ?? address.source,
        message: context.message ?? null
      }));

    await recordValueChange(tx, changeSet, key, previous, updated);

    const attribute = await tx.attributes.getAttribute(context.workspaceId, key.attribute_id);
    if (updated?.source_locale && attribute) {
      const chain = await entityChain(tx, context.workspaceId, key.entity_id);
      await rememberTranslation(tx, chain, attribute, updated);
    }
    // Who else holds the value no longer may, or may again
    if (attribute) {
      await markSameValueStale(
        tx,
        context.workspaceId,
        attribute,
        key,
        [previous, updated].flatMap(candidate => (candidate ? [candidate.value] : []))
      );
    }
    const describe = (candidate: ValueCandidateDb | null) =>
      candidate && {
        locale: candidate.locale,
        catalog: candidate.catalog,
        channel: candidate.channel,
        source: candidate.source,
        state: candidate.state,
        value: candidate.value
      };
    await tx.audit.insertEvents([
      {
        change_set_id: changeSet.id,
        ordinal: changeSet.nextOrdinal(),
        workspace_id: context.workspaceId,
        target_kind: 'value',
        target_id: key.attribute_id,
        target_label: attribute?.code ?? key.attribute_id,
        action: previous === null ? 'create' : updated === null ? 'delete' : 'update',
        schema_version: null,
        entity_id: key.entity_id,
        old_value: describe(previous),
        new_value: describe(updated)
      }
    ]);

    const below = await subtree(tx, context.workspaceId, key.entity_id);
    for (const id of below) {
      if (context.staleRecords) context.staleRecords.add(id);
      else await rebuildProjection(tx, context.workspaceId, id, options);
    }
    // What a rule writes or sets aside does not run rules from here: the run that did it goes on
    // with those that read it, in order, so they cannot loop
    if (!context.byRules && (context.approved || !isRuleSource(key.source))) {
      await runRules(tx, ruleContext(context, changeSet), key, ruleFunctions);
    }
    await markRuleProposalsStale(tx, context.workspaceId, below);
    return true;
  });

const ONE_SCOPE = 'A value is for a catalog or for a channel, not for both';

/**
 * A locale, catalog or channel is only accepted on an attribute that declares it, and only when it exists.
 * `''` is the explicit address of a value that is not scoped by it. Catalogs go with channels: an
 * attribute that varies by channel can also vary by catalog.
 */
const checkScope = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: { code: string; localizable: boolean; scopable: boolean },
  { locale = '', catalog = '', channel = '' }: Partial<ValueScope>
) => {
  if (locale !== '') {
    if (!attribute.localizable) {
      throw new ValueError(`Attribute '${attribute.code}' does not vary by locale`);
    }
    if (!(await db.locales.getLocale(workspaceId, locale))) {
      throw new ValueError(`Locale '${locale}' not found`);
    }
  }
  if (catalog !== '') {
    if (channel !== '') throw new ValueError(ONE_SCOPE);
    if (!attribute.scopable) {
      throw new ValueError(`Attribute '${attribute.code}' does not vary by catalog`);
    }
    if (!(await db.catalogs.getCatalog(workspaceId, catalog))) {
      throw new ValueError(`Catalog '${catalog}' not found`);
    }
  }
  if (channel !== '') {
    if (!attribute.scopable) {
      throw new ValueError(`Attribute '${attribute.code}' does not vary by channel`);
    }
    if (!(await db.locales.getChannel(workspaceId, channel))) {
      throw new ValueError(`Channel '${channel}' not found`);
    }
  }
};

/**
 * An attribute of a variant tree is edited at the level that owns it, and an axis value is set
 * when the variant is created. Entities outside a variant tree have no such restriction.
 */
const checkLevel = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  attribute: { id: string; code: string; overridable: boolean },
  allowAxis: boolean
) => {
  const entity = await db.entities.getEntity(workspaceId, entityId);
  if (!entity?.variant_definition_id) return;
  const definition = await db.variants.getDefinition(workspaceId, entity.variant_definition_id);
  if (!definition) return;

  const depth = (await entityChain(db, workspaceId, entityId)).length - 1;
  const owner = ownerLevel(definition.levels, attribute.id);
  const isAxis = definition.levels.some(level => level.axes.includes(attribute.id));
  if (owner !== depth && !(attribute.overridable && depth > owner && !isAxis)) {
    throw new ValueError(
      depth > owner
        ? `Attribute '${attribute.code}' cannot be overridden on an entity at level ${depth}`
        : `Attribute '${attribute.code}' is edited at level ${owner}, not on an entity at level ${depth}`
    );
  }
  if (depth > 0 && !allowAxis && definition.levels[depth - 1]?.axes.includes(attribute.id)) {
    throw new ValueError(
      `Attribute '${attribute.code}' is an axis and is set when the variant is created`
    );
  }
};

/** Whether any variant holds its own value for an attribute owned by a higher level. */
export const attributeHasOverrides = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attributeId: string
) => {
  for (const entityId of await db.values.listAttributeEntityIds(workspaceId, attributeId)) {
    const entity = await db.entities.getEntity(workspaceId, entityId);
    if (!entity?.variant_definition_id) continue;
    const definition = await db.variants.getDefinition(workspaceId, entity.variant_definition_id);
    if (!definition) continue;
    const depth = (await entityChain(db, workspaceId, entityId)).length - 1;
    if (depth > ownerLevel(definition.levels, attributeId)) return true;
  }
  return false;
};

/**
 * What a translation records about its source: the locale it was translated from, and the
 * sequence of the latest change to that source. Null when the value is not a translation, which is
 * when it is not localised, has no source locale, or the source has no value to translate from.
 * The source locale defaults to the fallback of the locale.
 */
const sourceMark = async (
  db: DatabaseAdapter,
  workspaceId: string,
  address: ValueAddress,
  requested: string | undefined
) => {
  const locale = address.locale ?? '';
  if (locale === '') return null;
  const source = requested ?? (await db.locales.getLocale(workspaceId, locale))?.fallback_code;
  if (!source) return null;
  if (source === locale) throw new ValueError('A value cannot be translated from its own locale');
  if (!(await db.locales.getLocale(workspaceId, source))) {
    throw new ValueError(`Locale '${source}' not found`);
  }
  const chain = await entityChain(db, workspaceId, address.entityId);
  const sequence = await db.values.latestChangeSequence(
    workspaceId,
    chain,
    address.attributeId,
    await sourceScope(db, workspaceId, source, address)
  );
  return sequence === 0 ? null : { source_locale: source, source_sequence: sequence };
};

type StoredAttribute = { type: string; config: unknown };

const warnsOnly = (attribute: StoredAttribute) =>
  (attribute.config as { severity?: string }).severity === 'warning';

const parseFor = (attribute: StoredAttribute, raw: unknown, previous: unknown) =>
  parseAttributeValue(
    { type: attribute.type, config: attribute.config } as AttributeDefinition,
    raw,
    { previous, ...(warnsOnly(attribute) ? { warnings: [] } : {}) }
  );

/** The checks of a value that need the database, such as that what it references exists. */
const checkStored = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: StoredAttribute,
  value: unknown,
  previous: unknown
) => {
  const problem = await findServerAttributeType(attribute.type)?.checkValue?.(
    db,
    workspaceId,
    value,
    attribute.config as Record<string, unknown>,
    previous
  );
  if (problem !== undefined) throw new ValueError(problem);
};

/**
 * The attribute of an address a source may write: one of the family of an entity that exists,
 * edited at its level of a variant tree, and varying by the locale and channel given.
 */
export const requireWritable = async (
  db: DatabaseAdapter,
  workspaceId: string,
  address: ValueAddress,
  {
    allowAxis = false,
    enforceOwnership = true
  }: { allowAxis?: boolean; enforceOwnership?: boolean } = {}
) => {
  const attribute = await db.attributes.getAttribute(workspaceId, address.attributeId);
  if (!attribute) throw new ValueError('Attribute not found');
  if (enforceOwnership) {
    checkOwnership(attribute, await policyOf(db, workspaceId, attribute), address.source);
  }
  if (!(await db.entities.getEntity(workspaceId, address.entityId))) {
    throw new ValueError('Entity not found');
  }
  if (!(await familyAttributeIds(db, workspaceId, address.entityId)).has(attribute.id)) {
    throw new ValueError(`Attribute '${attribute.code}' is not part of the family of the entity`);
  }
  await checkLevel(db, workspaceId, address.entityId, attribute, allowAxis);
  await checkScope(db, workspaceId, attribute, address);
  return attribute;
};

/**
 * The value as `setValue` would store it, without storing it; for values held until a person
 * accepts them. Uniqueness is only checked when the value is set.
 */
export const parseForAttribute = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: StoredAttribute,
  raw: unknown
) => {
  const { value } = parseFor(attribute, raw, undefined);
  await checkStored(db, workspaceId, attribute, value, undefined);
  return value;
};

/**
 * Sets the value one source has for an address. A proposal (`state: 'proposed'`) is stored but
 * does not resolve until it is accepted.
 */
export const setValue = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  raw: unknown,
  {
    state = 'active',
    allowAxis = false,
    sourceLocale,
    sourceSequence,
    skipUnchanged = false,
    enforceOwnership = true,
    ...options
  }: Options & {
    state?: CandidateState;
    allowAxis?: boolean;
    sourceLocale?: string;
    /**
     * With `sourceLocale`: the change sequence of the source the value was translated from, when
     * that is older than the source now, so that the translation shows as outdated
     */
    sourceSequence?: number;
    /** Leaves a candidate that already holds the value, in the state, untouched. */
    skipUnchanged?: boolean;
    /**
     * False only to put back what a source held before, as a restore does; a value its policy
     * no longer lists is kept but does not resolve.
     */
    enforceOwnership?: boolean;
  } = {}
): Promise<boolean> => {
  const attribute = await requireWritable(db, context.workspaceId, address, {
    allowAxis,
    enforceOwnership
  });
  const existing = await db.values.getCandidate(keyOf(context.workspaceId, address));
  // A warning only flags the record (see validation.check) instead of refusing the value
  const warnOnly = warnsOnly(attribute);
  const parsed = parseFor(attribute, raw, existing?.value);
  if (
    skipUnchanged &&
    sourceLocale === undefined &&
    existing !== null &&
    isDeepStrictEqual(existing.value, parsed.value) &&
    // A value rejected in review stays rejected until its source sends another
    (existing.state === state ||
      (existing.state === 'rejected' && state === 'active' && isUpstreamSource(address.source)))
  ) {
    return false;
  }
  if (state === 'active' && !warnOnly) {
    const conflict = await uniqueConflict(
      db,
      context.workspaceId,
      attribute,
      address,
      parsed.value
    );
    if (conflict !== null) throw new ValueError(conflict);
  }
  await checkStored(db, context.workspaceId, attribute, parsed.value, existing?.value);
  // What a rule writes is not a translation, so it never shows as outdated
  const current = isRuleSource(address.source)
    ? null
    : await sourceMark(db, context.workspaceId, address, sourceLocale);
  const mark =
    current !== null && sourceSequence !== undefined
      ? { ...current, source_sequence: Math.min(sourceSequence, current.source_sequence) }
      : current;

  await applyChange(db, context, address, options, () => ({
    ...keyOf(context.workspaceId, address),
    state,
    value: parsed.value,
    number: parsed.number,
    // Provenance describes the latest write only, never a mix of this writer and the one before
    actor: context.actor ?? null,
    token: context.token ?? null,
    job: context.job ?? null,
    raw_ref: context.rawRef ?? null,
    source_locale: mark?.source_locale ?? null,
    source_sequence: mark?.source_sequence ?? null,
    updated_at: new Date(),
    // Kept by `applyChange` when the value is the same as before
    ...notReviewed
  }));
  return true;
};

/**
 * Confirms that a translation still holds after its source changed, without editing it. Takes
 * the current state of the source as the one the translation is based on.
 */
export const markCurrent = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress
) => {
  const existing = await db.values.getCandidate(keyOf(context.workspaceId, address));
  if (!existing) throw new ValueError('Value not found');
  if (existing.source_locale === null) throw new ValueError('The value is not a translation');
  const attribute = await db.attributes.getAttribute(context.workspaceId, address.attributeId);
  if (attribute) {
    checkOwnership(attribute, await policyOf(db, context.workspaceId, attribute), address.source);
  }
  await db.core.transaction(async tx => {
    const mark = await sourceMark(tx, context.workspaceId, address, existing.source_locale!);
    const confirmed = {
      ...existing,
      source_sequence: mark?.source_sequence ?? existing.source_sequence
    };
    await tx.values.upsertCandidate(confirmed);
    const chain = await entityChain(tx, context.workspaceId, address.entityId);
    if (attribute) await rememberTranslation(tx, chain, attribute, confirmed);
    await tx.values.refreshOutdatedTranslations(context.workspaceId, chain);
    // Variants below may inherit the translation
    await markQualityStale(tx, context.workspaceId);
  });
};

/**
 * Confirms that a variant's own value over an inherited one is meant, without editing it. Holds for
 * the value shown at the address, whichever source set it, until it or what it replaces changes.
 */
export const markOverrideReviewed = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: Omit<ValueAddress, 'source'>
) =>
  db.core.transaction(async tx => {
    const { workspaceId } = context;
    const { entityId, attributeId } = address;
    const attribute = await tx.attributes.getAttribute(workspaceId, attributeId);
    if (!attribute) throw new ValueError('Attribute not found');
    const scope = scopeOfAddress(address);
    const chain = await entityChain(tx, workspaceId, entityId);
    const request = {
      chain,
      candidates: (await tx.values.listCandidates(workspaceId, chain)).filter(
        candidate => candidate.attribute_id === attributeId
      ),
      locales: await tx.locales.listLocales(workspaceId),
      catalog: await effectiveCatalog(tx, workspaceId, scope),
      sources: (await policyOf(tx, workspaceId, attribute)).sources
    };
    const winner = ownWinner(request, scope);
    if (!winner) throw new ValueError('The entity has no value of its own here');

    const entity = await tx.entities.getEntity(workspaceId, entityId);
    const definition =
      entity?.variant_definition_id == null
        ? null
        : await tx.variants.getDefinition(workspaceId, entity.variant_definition_id);
    if (!definition || chain.length - 1 <= ownerLevel(definition.levels, attributeId)) {
      throw new ValueError('The value does not override an inherited one');
    }
    await tx.values.upsertCandidate({
      ...winner,
      reviewed_by: context.actor ?? null,
      reviewed_at: new Date(),
      reviewed_over: replacedValue(request, scope)
    });
  });

/** Takes back the confirmation of an override. */
export const clearOverrideReview = async (
  db: DatabaseAdapter,
  { workspaceId }: WriteContext,
  address: Omit<ValueAddress, 'source'>
) =>
  db.core.transaction(async tx => {
    const scope = scopeOfAddress(address);
    const reviewed = (await tx.values.listCandidates(workspaceId, [address.entityId])).filter(
      candidate =>
        candidate.attribute_id === address.attributeId &&
        sameScope(candidate, scope) &&
        candidate.reviewed_at !== null
    );
    for (const candidate of reviewed) {
      await tx.values.upsertCandidate({ ...candidate, ...notReviewed });
    }
  });

/** Whether the source of a translation has changed since it was written or confirmed. */
export const isOutdated = async (
  db: DatabaseAdapter,
  workspaceId: string,
  chain: string[],
  candidate: Pick<
    ValueCandidateDb,
    'attribute_id' | 'catalog' | 'channel' | 'source_locale' | 'source_sequence'
  >
) =>
  candidate.source_locale !== null &&
  candidate.source_sequence !== null &&
  (await db.values.latestChangeSequence(
    workspaceId,
    chain,
    candidate.attribute_id,
    await sourceScope(db, workspaceId, candidate.source_locale, candidate)
  )) > candidate.source_sequence;

/** Removes the candidate of one source. Returns false when there was none. */
export const removeValue = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  options: Options = {}
) => applyChange(db, context, address, options, () => null);

const ruleFunctions: ValueFunctions = {
  set: setValue,
  remove: removeValue,
  // Read when called, as it is defined further down
  setState: (...args) => setValueState(...args),
  subtree,
  chain: entityChain,
  familyIds: familyAttributeIds,
  isRefusal: (error): error is Error =>
    error instanceof ValueError || error instanceof AttributeValueError
};

/**
 * Runs every rule on the record and its variants. For what changes a record without writing its
 * values, such as creating it or changing its family. Call in a transaction.
 */
export const applyRules = (tx: DatabaseAdapter, context: WriteContext, entityId: string) =>
  runAllRules(tx, ruleContext(context), entityId, ruleFunctions);

/**
 * Runs the rules for catalogs on a variant tree in which a record may have entered or left one.
 * Give it the root. Call in a transaction.
 */
export const applyCatalogRules = (tx: DatabaseAdapter, context: WriteContext, rootId: string) =>
  runCatalogRules(tx, ruleContext(context), rootId, ruleFunctions);

/** Brings one record in line with a rule that was added, changed or removed. */
export const applyRule = (
  tx: DatabaseAdapter,
  context: WriteContext,
  entityId: string,
  code: string,
  trace?: UnitTrace[]
) => reconcileRule(tx, ruleContext(context), entityId, code, ruleFunctions, trace);

/** Accepts or rejects a candidate, or takes an active one back to proposed. */
export const setValueState = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  state: CandidateState,
  options: Options = {}
) => {
  const changed = await applyChange(db, context, address, options, previous =>
    previous && previous.state !== state ? { ...previous, state, updated_at: new Date() } : previous
  );
  if (!changed) throw new ValueError('Value not found');
};

/** Where a stored value came from: who wrote it, how and when. */
export type Provenance = {
  source: string;
  actor: string | null;
  token: string | null;
  job: string | null;
  raw_ref: string | null;
  updated_at: Date;
};

export const provenanceOf = (candidate: ValueCandidateDb): Provenance => ({
  source: candidate.source,
  actor: candidate.actor,
  token: candidate.token,
  job: candidate.job,
  raw_ref: candidate.raw_ref,
  updated_at: candidate.updated_at
});

export type ReadValue = {
  attribute_id: string;
  value: unknown;
  /** True when the value is set on an ancestor, not on the entity. */
  inherited: boolean;
  /** True when the entity sets its own value over one set on an ancestor. */
  overridden: boolean;
  /** Who confirmed the entity's own value as an override; null when nobody has, or it changed. */
  review: OverrideReview | null;
  /** True when the attribute is outside the family of the entity; only listed on request. */
  dormant: boolean;
  from: { entity_id: string; source: string } & ValueScope;
  /** The locale the value is taken from when a fallback locale supplied it; null otherwise. */
  fallback: { locale: string } | null;
  /**
   * Other sources with a different value at the same address, which lost on precedence, with the
   * open conflict to review between that value and the one set by hand, if there is one.
   */
  conflicts: {
    source: string;
    value: unknown;
    provenance: Provenance;
    conflict_id: string | null;
    conflict_revision: string | null;
  }[];
  /** Where the value shown came from. */
  provenance: Provenance;
  /** Why the value won: the policy that applied and every candidate resolution looked at. */
  precedence: {
    policy: readonly string[];
    policy_from: EffectivePolicy['from'];
    candidates: {
      entity_id: string;
      locale: string;
      catalog: string;
      channel: string;
      source: string;
      value: unknown;
      rank: number | null;
      pattern: string | null;
      outcome: PrecedenceOutcome;
      provenance: Provenance;
    }[];
  };
  /** The locale the value was translated from, when it is a translation. */
  source_locale: string | null;
  /** True when the source of the translation changed after it was written or confirmed. */
  outdated: boolean;
};

/**
 * What an entity shows for a locale and a channel or catalog, one entry per attribute that has a value on the
 * entity or on one of its ancestors. Resolved on read, so it does not depend on the projection.
 */
export const readValues = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  {
    locale = '',
    catalog: asked = '',
    channel = '',
    includeDormant = false
  }: Partial<ValueScope> & { includeDormant?: boolean },
  {
    fallbacks: override,
    readable
  }: Options & {
    /**
     * Whether the reader may see values of the attribute at the locale (`''` for none). Others
     * take no part, so a readable fallback is used in their place. Leave out for everything.
     */
    readable?: (attributeId: string, locale: string) => boolean;
  } = {}
): Promise<ReadValue[]> => {
  if (asked !== '' && channel !== '') throw new ValueError(ONE_SCOPE);
  const catalog = await effectiveCatalog(db, workspaceId, { catalog: asked, channel });
  const chain = await entityChain(db, workspaceId, entityId);
  const policies = await policiesByAttribute(db, workspaceId);
  const locales = await localesOf(db, workspaceId, override);
  const stored = await db.values.listCandidates(workspaceId, chain);
  const candidates = readable
    ? stored.filter(candidate => readable(candidate.attribute_id, candidate.locale))
    : stored;
  const openConflicts = await db.conflicts.listOpenForEntities(workspaceId, chain);

  const allowed = await familyAttributeIds(db, workspaceId, entityId);
  const attributeIds = [...new Set(candidates.map(candidate => candidate.attribute_id))]
    .filter(id => includeDormant || allowed.has(id))
    .toSorted();
  const values: ReadValue[] = [];
  for (const attributeId of attributeIds) {
    const policy = policies.get(attributeId) ?? effectivePolicy(null, []);
    const result = resolveValue({
      chain,
      candidates: candidates.filter(candidate => candidate.attribute_id === attributeId),
      locale,
      catalog,
      channel,
      locales,
      ...(override ? { fallbacks: override(locale) } : {}),
      sources: policy.sources
    });
    if (result) {
      const at = (source: string) =>
        candidates.find(
          candidate =>
            candidate.attribute_id === attributeId &&
            candidate.entity_id === result.from.entity_id &&
            sameScope(candidate, result.from) &&
            candidate.source === source
        )!;
      const winner = at(result.from.source);
      values.push({
        attribute_id: attributeId,
        source_locale: winner.source_locale,
        outdated: await isOutdated(db, workspaceId, chain, winner),
        inherited: result.from.entity_id !== entityId,
        overridden:
          result.from.entity_id === entityId &&
          candidates.some(
            candidate =>
              candidate.attribute_id === attributeId &&
              candidate.entity_id !== entityId &&
              candidate.state === 'active'
          ),
        review:
          winner.reviewed_at !== null && winner.entity_id === entityId
            ? reviewOf(
                {
                  chain,
                  candidates: stored.filter(candidate => candidate.attribute_id === attributeId),
                  locales,
                  // The value may be set for another scope than the one read
                  catalog: await effectiveCatalog(db, workspaceId, winner),
                  ...(override ? { fallbacks: override(winner.locale) } : {}),
                  sources: policy.sources
                },
                winner
              )
            : null,
        dormant: !allowed.has(attributeId),
        value: result.value,
        from: result.from,
        fallback: result.fallback,
        conflicts: result.conflicts.map(conflict => {
          // A conflict is between the value set by hand and an upstream one, whichever won
          const upstream =
            result.from.source === UI_SOURCE
              ? conflict.source
              : conflict.source === UI_SOURCE
                ? result.from.source
                : null;
          const open = openConflicts.find(
            candidate =>
              candidate.attribute_id === attributeId &&
              candidate.entity_id === result.from.entity_id &&
              sameScope(candidate, result.from) &&
              candidate.source === upstream
          );
          // From the values returned, so the revision is of what the reader sees
          const revision = () =>
            result.from.source === UI_SOURCE
              ? conflictRevision(result.value, conflict.value)
              : conflictRevision(conflict.value, result.value);
          return {
            ...conflict,
            provenance: provenanceOf(at(conflict.source)),
            conflict_id: open?.id ?? null,
            conflict_revision: open ? revision() : null
          };
        }),
        provenance: provenanceOf(winner),
        precedence: {
          policy: policy.sources,
          policy_from: policy.from,
          candidates: result.explanation.map(({ candidate, rank, pattern, outcome }) => ({
            entity_id: candidate.entity_id,
            locale: candidate.locale,
            catalog: candidate.catalog,
            channel: candidate.channel,
            source: candidate.source,
            value: candidate.value,
            rank,
            pattern,
            outcome,
            provenance: provenanceOf(candidate)
          }))
        }
      });
    }
  }
  return values;
};
