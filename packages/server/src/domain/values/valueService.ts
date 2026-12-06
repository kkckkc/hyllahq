import { randomUUID } from 'node:crypto';
import { type AttributeDefinition, parseAttributeValue } from '../attributes/attributeValues';
import type { DatabaseAdapter } from '../../db/database';
import type {
  CandidateKey,
  CandidateState,
  ResolvedValues,
  ValueCandidateDb,
  ValueChangeDb
} from './db/valuesDatabase';
import { resolveValue, type SourceRank } from './resolveValue';

export class ValueError extends Error {}

/** The locales to try after `locale`. Replaced by the locale tables with #5. */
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

/** The entity followed by its ancestors. */
const entityChain = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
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
const subtree = async (db: DatabaseAdapter, workspaceId: string, entityId: string) => {
  const ids = [entityId];
  for (let index = 0; index < ids.length; index++) {
    const children = await db.entities.listEntities(workspaceId, { parent_id: ids[index] });
    ids.push(...children.map(child => child.id));
  }
  return ids;
};

/** Rebuilds what is shown for one entity from the candidates on it and its ancestors. */
export const rebuildProjection = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  { fallbacks = () => [], rank }: Options = {}
) => {
  const chain = await entityChain(db, workspaceId, entityId);
  const candidates = (await db.values.listCandidates(workspaceId, chain)).filter(
    candidate => candidate.state === 'active'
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
      fallbacks: fallbacks(locale),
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
 * Sets the value one source has for an address. A proposal (`state: 'proposed'`) is stored but
 * does not resolve until it is accepted.
 */
export const setValue = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  raw: unknown,
  { state = 'active', ...options }: Options & { state?: CandidateState } = {}
) => {
  const attribute = await db.attributes.getAttribute(context.workspaceId, address.attributeId);
  if (!attribute) throw new ValueError('Attribute not found');

  if (!(await db.entities.getEntity(context.workspaceId, address.entityId))) {
    throw new ValueError('Entity not found');
  }

  const existing = await db.values.getCandidate(keyOf(context.workspaceId, address));
  const parsed = parseAttributeValue(
    { type: attribute.type, config: attribute.config } as AttributeDefinition,
    raw,
    { previous: existing?.value }
  );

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
