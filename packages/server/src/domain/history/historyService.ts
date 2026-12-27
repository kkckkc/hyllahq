import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { markChangesStale } from '../readiness/markStale';
import { markStatusChangesStale } from '../rules/markProposalsStale';
import type { ChangeTargetDb, EntityChangeDb, HistoryKind } from './db/historyDatabase';

/**
 * An open change set. Everything one request changes is written under one, so that the request
 * is one version. Ordinals are shared by everything written under it.
 */
export type ChangeSetHandle = {
  id: string;
  workspaceId: string;
  sequence: number;
  nextOrdinal: () => number;
};

export type ChangeSetOptions = {
  workspaceId: string;
  actor?: string | null;
  /** The API token the changes are made through. */
  token?: string | null;
  /** The job run that makes the changes. */
  job?: string | null;
  source?: string;
  message?: string | null;
};

/** Opens a change set. Call it with the adapter of the transaction that makes the changes. */
export const openChangeSet = async (
  db: DatabaseAdapter,
  options: ChangeSetOptions
): Promise<ChangeSetHandle> => {
  const id = randomUUID();
  const sequence = await db.values.nextSequence(options.workspaceId);
  await db.values.createChangeSet({
    id,
    workspace_id: options.workspaceId,
    sequence,
    actor: options.actor ?? null,
    token: options.token ?? null,
    job: options.job ?? null,
    source: options.source ?? 'ui',
    message: options.message ?? null,
    created_at: new Date()
  });
  let ordinal = 0;
  return {
    id,
    workspaceId: options.workspaceId,
    sequence,
    nextOrdinal: () => ordinal++
  };
};

export type HistoryInput = {
  entityId: string;
  kind: HistoryKind;
  targetKey: string;
  old: unknown;
  new: unknown;
};

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Adds changes to the versions of records. Changes that leave the value as it was are skipped. */
export const recordHistory = async (
  db: DatabaseAdapter,
  changeSet: ChangeSetHandle,
  inputs: HistoryInput[]
) => {
  const changes = inputs
    .filter(input => !sameJson(input.old, input.new))
    .map(input => ({
      change_set_id: changeSet.id,
      ordinal: changeSet.nextOrdinal(),
      workspace_id: changeSet.workspaceId,
      entity_id: input.entityId,
      kind: input.kind,
      target_key: input.targetKey,
      old_value: input.old ?? null,
      new_value: input.new ?? null
    }));
  if (changes.length === 0) return;
  await db.history.insertChanges(changes);
  await markChangesStale(db, changeSet.workspaceId, changes);
  await markStatusChangesStale(db, changeSet.workspaceId, changes);
};

/** The key of a value change: where the candidate lives. */
export const valueTargetKey = (address: {
  attributeId: string;
  locale: string;
  catalog: string;
  channel: string;
  source: string;
}) =>
  [address.attributeId, address.locale, address.catalog, address.channel, address.source].join('|');

export const parseValueTargetKey = (key: string) => {
  const [attributeId = '', locale = '', catalog = '', channel = '', source = ''] = key.split('|');
  return { attributeId, locale, catalog, channel, source };
};

/** The locale in an asset alt-text target of the form `link|locale`. */
export const assetAltLocale = (key: string): string | null => {
  const separator = key.indexOf('|');
  return separator > 0 && separator < key.length - 1 ? key.slice(separator + 1) : null;
};

/** Net changes between versions: the first old and the last new per target; unchanged ones drop. */
export const netChanges = <
  T extends {
    kind: HistoryKind;
    target_key: string;
    entity_id?: string;
    old_value: unknown;
    new_value: unknown;
  }
>(
  changes: T[]
) => {
  const net = new Map<
    string,
    { kind: HistoryKind; target_key: string; old: unknown; new: unknown }
  >();
  for (const change of changes) {
    const key = `${change.entity_id ?? ''}\u0000${change.kind}\u0000${change.target_key}`;
    const existing = net.get(key);
    if (existing) existing.new = change.new_value;
    else
      net.set(key, {
        kind: change.kind,
        target_key: change.target_key,
        old: change.old_value,
        new: change.new_value
      });
  }
  return [...net.values()].filter(change => !sameJson(change.old, change.new));
};

type RecordChange = Pick<EntityChangeDb, 'kind' | 'target_key' | 'old_value' | 'new_value'> & {
  sequence: number;
};

/**
 * What a record held as of a version, from all of its changes in order. A target that first
 * changed later held what that change replaced. Conflict decisions are not part of the state.
 */
export const stateAt = (changes: readonly RecordChange[], sequence: number) => {
  const state = new Map<string, { kind: HistoryKind; target_key: string; value: unknown }>();
  for (const change of changes) {
    if (change.kind === 'conflict') continue;
    const key = `${change.kind}\u0000${change.target_key}`;
    const past = change.sequence <= sequence;
    if (!past && state.has(key)) continue;
    state.set(key, {
      kind: change.kind,
      target_key: change.target_key,
      value: past ? change.new_value : change.old_value
    });
  }
  return [...state.values()].filter(item => item.value !== null);
};

const SUMMARY_SIZE = 3;

/** The first things a version changed, from its changes in order; a target counts once. */
export const summarize = (
  changes: readonly Pick<ChangeTargetDb, 'kind' | 'target_key' | 'had_old' | 'has_new'>[]
) => {
  const targets = new Map<string, (typeof changes)[number]>();
  for (const change of changes) {
    const key = `${change.kind}\u0000${change.target_key}`;
    const first = targets.get(key);
    targets.set(key, first ? { ...first, has_new: change.has_new } : change);
  }
  return [...targets.values()]
    .filter(target => target.had_old || target.has_new)
    .slice(0, SUMMARY_SIZE)
    .map(({ kind, target_key, had_old, has_new }) => ({
      kind,
      target_key,
      action: !had_old ? ('added' as const) : has_new ? ('changed' as const) : ('removed' as const)
    }));
};

/** Opens a change set of its own for changes that are not part of a larger request. */
export const recordChanges = async (
  db: DatabaseAdapter,
  options: ChangeSetOptions & { changeSet?: ChangeSetHandle },
  inputs: HistoryInput[]
) => {
  if (inputs.every(input => sameJson(input.old, input.new))) return;
  await recordHistory(db, options.changeSet ?? (await openChangeSet(db, options)), inputs);
};
