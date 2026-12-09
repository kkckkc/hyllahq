import { randomUUID } from 'node:crypto';
import { type AttributeDefinition, parseAttributeValue } from '../attributes/attributeValues';
import type { DatabaseAdapter } from '../../db/database';
import { effectiveAttributeIds } from '../entities/familyRules';
import type {
  CandidateKey,
  CandidateState,
  ResolvedValues,
  ValueCandidateDb,
  ValueChangeDb
} from './db/valuesDatabase';
import { ownerLevel } from '../variants/db/variantsDatabase';
import { resolveValue, type SourceRank } from './resolveValue';

export class ValueError extends Error {}

/** The locales to try after `locale`. By default they come from the locale tables. */
export type LocaleFallbacks = (locale: string) => readonly string[];

type Options = { fallbacks?: LocaleFallbacks; rank?: SourceRank };

export type WriteContext = {
  workspaceId: string;
  actor?: string | null;
  job?: string | null;
  rawRef?: string | null;
  message?: string | null;
};

export type ValueAddress = {
  entityId: string;
  attributeId: string;
  /** Defaults to `''`, not localised */
  locale?: string;
  /** Defaults to `''`, not channel specific */
  channel?: string;
  source: string;
};

const keyOf = (workspaceId: string, address: ValueAddress): CandidateKey => ({
  workspace_id: workspaceId,
  entity_id: address.entityId,
  attribute_id: address.attributeId,
  locale: address.locale ?? '',
  channel: address.channel ?? '',
  source: address.source
});

/**
 * The attributes the family of an entity allows: its base groups and the groups of the family.
 * Values for other attributes stay stored but are dormant, which is how a family change keeps
 * them. Base attribute values never go dormant, since every family includes the base groups.
 */
export const familyAttributeIds = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string
) => {
  const entity = await db.entities.getEntity(workspaceId, entityId);
  if (!entity) throw new ValueError('Entity not found');
  const [typeLinks, familyLinks, memberships] = await Promise.all([
    db.entities.listEntityTypeGroups(workspaceId),
    db.entities.listFamilyGroups(workspaceId),
    db.attributes.listMemberships(workspaceId)
  ]);
  const own = (links: { owner_id: string; group_id: string }[], id: string) =>
    links.filter(l => l.owner_id === id).map(l => l.group_id);
  return new Set(
    effectiveAttributeIds(
      own(typeLinks, entity.entity_type_id),
      own(familyLinks, entity.family_id),
      memberships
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

/** The entity and everything below it. */
export const subtree = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const ids = [entityId];
  for (let index = 0; index < ids.length; index++) {
    const children = await db.entities.listEntities(workspaceId, { parent_id: ids[index] });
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

/** Rebuilds what is shown for one entity from the candidates on it and its ancestors. */
export const rebuildProjection = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  { fallbacks: override, rank }: Options = {}
) => {
  const locales = await localesOf(db, workspaceId, override);
  const chain = await entityChain(db, workspaceId, entityId);
  const allowed = await familyAttributeIds(db, workspaceId, entityId);
  const candidates = (await db.values.listCandidates(workspaceId, chain)).filter(
    candidate => candidate.state === 'active' && allowed.has(candidate.attribute_id)
  );

  const addresses = new Map<string, { attribute: string; locale: string; channel: string }>();
  for (const candidate of candidates) {
    addresses.set(`${candidate.attribute_id}\u0000${candidate.locale}\u0000${candidate.channel}`, {
      attribute: candidate.attribute_id,
      locale: candidate.locale,
      channel: candidate.channel
    });
  }

  const resolved: ResolvedValues = {};
  for (const { attribute, locale, channel } of addresses.values()) {
    const result = resolveValue({
      chain,
      candidates: candidates.filter(candidate => candidate.attribute_id === attribute),
      locale,
      channel,
      locales,
      ...(override ? { fallbacks: override(locale) } : {}),
      ...(rank ? { rank } : {})
    });
    if (result) {
      resolved[attribute] = { ...resolved[attribute], [`${locale}|${channel}`]: result.value };
    }
  }

  await db.values.setResolved(workspaceId, entityId, resolved);
  return resolved;
};

/** Rebuilds the projection of every entity in the workspace. */
export const rebuildAllProjections = async (
  db: DatabaseAdapter,
  workspaceId: string,
  options: Options = {}
) => {
  await db.values.deleteAllResolved(workspaceId);
  for (const entity of await db.entities.listEntities(workspaceId, {})) {
    await rebuildProjection(db, workspaceId, entity.id, options);
  }
};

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
    const updated = next(previous);

    if (previous === null && updated === null) return false;

    if (updated) await tx.values.upsertCandidate(updated);
    else await tx.values.deleteCandidate(key);

    const now = new Date();
    const changeSetId = randomUUID();
    await tx.values.createChangeSet({
      id: changeSetId,
      workspace_id: context.workspaceId,
      sequence: await tx.values.nextSequence(context.workspaceId),
      actor: context.actor ?? null,
      source: address.source,
      message: context.message ?? null,
      created_at: now
    });

    const change: ValueChangeDb = {
      change_set_id: changeSetId,
      ordinal: 0,
      entity_id: key.entity_id,
      attribute_id: key.attribute_id,
      locale: key.locale,
      channel: key.channel,
      source: key.source,
      old_state: previous?.state ?? null,
      new_state: updated?.state ?? null,
      old_value: previous?.value ?? null,
      new_value: updated?.value ?? null
    };
    await tx.values.insertValueChanges([change]);

    for (const id of await subtree(tx, context.workspaceId, key.entity_id)) {
      await rebuildProjection(tx, context.workspaceId, id, options);
    }
    return true;
  });

/**
 * A locale or channel is only accepted on an attribute that declares it, and only when it exists.
 * `''` is the explicit address of a value that is not scoped by it.
 */
const checkScope = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: { code: string; localizable: boolean; scopable: boolean },
  { locale = '', channel = '' }: Pick<ValueAddress, 'locale' | 'channel'>
) => {
  if (locale !== '') {
    if (!attribute.localizable) {
      throw new ValueError(`Attribute '${attribute.code}' does not vary by locale`);
    }
    if (!(await db.locales.getLocale(workspaceId, locale))) {
      throw new ValueError(`Locale '${locale}' not found`);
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
 * Checks what a pure parse cannot: that every referenced entity exists, is of an allowed type and
 * is not archived, unless it was already referenced.
 */
const checkReferences = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attribute: AttributeDefinition,
  value: unknown,
  previous: unknown
) => {
  if (attribute.type !== 'entity_reference') return;
  const ids = attribute.config.multiple ? (value as string[]) : [value as string];
  const before = new Set(Array.isArray(previous) ? previous : [previous]);
  for (const id of ids) {
    const target = await db.entities.getEntity(workspaceId, id);
    if (!target) throw new ValueError(`Entity '${id}' not found`);
    const type = await db.entities.getEntityType(workspaceId, target.entity_type_id);
    if (!type || !attribute.config.entity_types.includes(type.code)) {
      throw new ValueError(`Entities of type '${type?.code ?? 'unknown'}' are not allowed here`);
    }
    if (target.status === 'archived' && !before.has(id)) {
      throw new ValueError(`Entity '${id}' is archived`);
    }
  }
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
    ...options
  }: Options & { state?: CandidateState; allowAxis?: boolean } = {}
) => {
  const attribute = await db.attributes.getAttribute(context.workspaceId, address.attributeId);
  if (!attribute) throw new ValueError('Attribute not found');

  if (!(await db.entities.getEntity(context.workspaceId, address.entityId))) {
    throw new ValueError('Entity not found');
  }

  if (!(await familyAttributeIds(db, context.workspaceId, address.entityId)).has(attribute.id)) {
    throw new ValueError(`Attribute '${attribute.code}' is not part of the family of the entity`);
  }
  await checkLevel(db, context.workspaceId, address.entityId, attribute, allowAxis);
  const existing = await db.values.getCandidate(keyOf(context.workspaceId, address));
  await checkScope(db, context.workspaceId, attribute, address);

  const definition = { type: attribute.type, config: attribute.config } as AttributeDefinition;
  const parsed = parseAttributeValue(definition, raw, { previous: existing?.value });
  await checkReferences(db, context.workspaceId, definition, parsed.value, existing?.value);

  await applyChange(db, context, address, options, previous => ({
    ...keyOf(context.workspaceId, address),
    state,
    value: parsed.value,
    number: parsed.number,
    actor: context.actor ?? previous?.actor ?? null,
    job: context.job ?? null,
    raw_ref: context.rawRef ?? null,
    updated_at: new Date()
  }));
};

/** Removes the candidate of one source. Returns false when there was none. */
export const removeValue = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  options: Options = {}
) => applyChange(db, context, address, options, () => null);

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

export type ReadValue = {
  attribute_id: string;
  value: unknown;
  /** True when the value is set on an ancestor, not on the entity. */
  inherited: boolean;
  /** True when the entity sets its own value over one set on an ancestor. */
  overridden: boolean;
  /** True when the attribute is outside the family of the entity; only listed on request. */
  dormant: boolean;
  from: { entity_id: string; locale: string; channel: string; source: string };
  /** The locale the value is taken from when a fallback locale supplied it; null otherwise. */
  fallback: { locale: string } | null;
};

/**
 * What an entity shows for a locale and channel, one entry per attribute that has a value on the
 * entity or on one of its ancestors. Resolved on read, so it does not depend on the projection.
 */
export const readValues = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  {
    locale = '',
    channel = '',
    includeDormant = false
  }: { locale?: string; channel?: string; includeDormant?: boolean },
  { fallbacks: override, rank }: Options = {}
): Promise<ReadValue[]> => {
  const chain = await entityChain(db, workspaceId, entityId);
  const locales = await localesOf(db, workspaceId, override);
  const candidates = await db.values.listCandidates(workspaceId, chain);

  const allowed = await familyAttributeIds(db, workspaceId, entityId);
  const attributeIds = [...new Set(candidates.map(candidate => candidate.attribute_id))]
    .filter(id => includeDormant || allowed.has(id))
    .toSorted();
  const values: ReadValue[] = [];
  for (const attributeId of attributeIds) {
    const result = resolveValue({
      chain,
      candidates: candidates.filter(candidate => candidate.attribute_id === attributeId),
      locale,
      channel,
      locales,
      ...(override ? { fallbacks: override(locale) } : {}),
      ...(rank ? { rank } : {})
    });
    if (result) {
      values.push({
        attribute_id: attributeId,
        inherited: result.from.entity_id !== entityId,
        overridden:
          result.from.entity_id === entityId &&
          candidates.some(
            candidate =>
              candidate.attribute_id === attributeId &&
              candidate.entity_id !== entityId &&
              candidate.state === 'active'
          ),
        dormant: !allowed.has(attributeId),
        ...result
      });
    }
  }
  return values;
};
