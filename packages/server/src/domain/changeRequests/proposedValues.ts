import { isDeepStrictEqual } from 'node:util';
import { isAiSource, isRuleSource, UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { shownValue, writeSuggestedValue } from '../aiSuggestions/suggestedValue';
import { policyOf } from '../attributes/attributePolicy';
import { writeValues } from '../records/bulkWrite';
import { outrankingOf } from '../values/outranking';
import {
  isValueRefusal,
  keyOf,
  removeValue,
  requireWritable,
  setValue,
  setValueState,
  type ValueAddress,
  ValueError,
  type WriteContext
} from '../values/valueService';
import { toApi } from '../values/valuesOrpc';
import type { ChangeRequestItemDb } from './db/changeRequestsDatabase';

/*
 * How a proposed value is read and written, whoever proposed it. One proposed by hand becomes the
 * value set by hand; one an import, an AI provider or a rule proposed becomes that source's, so that its
 * precedence and provenance are as if it had been written at once.
 */

export type Address = Pick<ChangeRequestItemDb, 'attribute_id' | 'locale' | 'catalog' | 'channel'>;

/** Names a value of a record, in the way the API and field errors do. */
export const valueKey = (item: Address) =>
  `${item.attribute_id}:${toApi(item.locale)}:${toApi(item.catalog)}:${toApi(item.channel)}`;

const isByHand = (item: Pick<ChangeRequestItemDb, 'source'>) => item.source === UI_SOURCE;

const addressOf = (entityId: string, item: Address & { source: string }) => ({
  entityId,
  attributeId: item.attribute_id,
  locale: item.locale,
  catalog: item.catalog,
  channel: item.channel,
  source: item.source
});

/**
 * The value a proposed one would replace: what its source holds at the address, or for an AI
 * suggestion or a rule what the record shows. Null when there is none.
 */
export const replacedValue = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  item: Address & { source: string }
): Promise<unknown> => {
  const address = addressOf(entityId, item);
  if (isAiSource(item.source) || isRuleSource(item.source))
    return shownValue(db, workspaceId, address);
  const candidate = await db.values.getCandidate(keyOf(workspaceId, address));
  return candidate === null || candidate.state === 'rejected' ? null : (candidate.value ?? null);
};

/** The items as the value API takes them. */
export const toValues = (items: readonly ChangeRequestItemDb[]) =>
  items.map(item => ({
    attribute_id: item.attribute_id,
    locale: toApi(item.locale),
    catalog: toApi(item.catalog),
    channel: toApi(item.channel),
    value: item.value ?? null
  }));

/**
 * Writes what a rule proposed as its value, and sets aside what would still be shown instead, as
 * the reviewer asked for this value. The rules that read it run.
 */
const writeRuleValue = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  value: unknown
): Promise<boolean> => {
  const writer: WriteContext = { ...context, approved: true };
  if (value === null) return removeValue(tx, writer, address);
  const wrote = await setValue(tx, writer, address, value, { skipUnchanged: true });
  const attribute = await requireWritable(tx, context.workspaceId, address);
  const { sources } = await policyOf(tx, context.workspaceId, attribute);
  const candidates = await tx.values.listCandidates(context.workspaceId, [address.entityId]);
  const inTheWay = outrankingOf(candidates, sources, address, value);
  for (const { source } of inTheWay) {
    await setValueState(tx, writer, { ...address, source }, 'rejected');
  }
  return wrote || inTheWay.length > 0;
};

const writeSourced = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  entityId: string,
  item: ChangeRequestItemDb
): Promise<boolean> => {
  const address = addressOf(entityId, item);
  const writer = { ...context, rawRef: item.raw_ref };
  if (isRuleSource(item.source)) return writeRuleValue(tx, writer, address, item.value);
  if (item.value === null) return removeValue(tx, writer, address);
  if (isAiSource(item.source)) {
    await writeSuggestedValue(tx, writer, address, item.value, message => new ValueError(message));
    return true;
  }
  return setValue(tx, writer, address, item.value, { skipUnchanged: true });
};

/** Thrown to take back what a rehearsal wrote; carries whether that changed anything. */
class RehearsalRollback extends Error {
  constructor(readonly changed: boolean) {
    super('rehearsal');
  }
}

/** What writing a value of a source would do, without writing it: change something, or fail. */
export const rehearseSourced = async (
  db: DatabaseAdapter,
  workspaceId: string,
  userId: string,
  entityId: string,
  item: ChangeRequestItemDb
): Promise<{ changed: boolean; refused: string | null }> => {
  try {
    return await db.core.transaction(tx =>
      tx.core.savepoint(async inner => {
        throw new RehearsalRollback(
          await writeSourced(inner, { workspaceId, actor: userId }, entityId, item)
        );
      })
    );
  } catch (error) {
    if (error instanceof RehearsalRollback) return { changed: error.changed, refused: null };
    if (!(error instanceof Error) || !isValueRefusal(error)) throw error;
    return { changed: false, refused: error.message };
  }
};

/** The messages of values that would be refused now, by `valueKey`; nothing is written. */
export const rehearse = async (
  db: DatabaseAdapter,
  workspaceId: string,
  userId: string,
  entityId: string,
  items: readonly ChangeRequestItemDb[]
): Promise<Map<string, string>> => {
  const refused = new Map<string, string>();
  const byHand = items.filter(isByHand);
  if (byHand.length > 0) {
    try {
      await writeValues(db, { workspaceId, actor: userId }, entityId, toValues(byHand), true);
    } catch (error) {
      if (!(error instanceof ORPCError)) throw error;
      const fields = (error.data as { field_errors?: Record<string, string> } | undefined)
        ?.field_errors;
      if (fields === undefined) throw error;
      for (const [key, message] of Object.entries(fields)) refused.set(key, message);
    }
  }
  for (const item of items) {
    if (isByHand(item)) continue;
    const { refused: message } = await rehearseSourced(db, workspaceId, userId, entityId, item);
    if (message !== null) refused.set(valueKey(item), message);
  }
  return refused;
};

/**
 * Writes proposed values as those of their sources. The caller holds the transaction, has checked
 * what the writer may do and gives the version they are recorded in.
 */
export const writeProposed = async (
  tx: DatabaseAdapter,
  context: WriteContext & Required<Pick<WriteContext, 'changeSet'>>,
  entityId: string,
  items: readonly ChangeRequestItemDb[]
) => {
  for (const item of items) {
    try {
      await writeSourced(tx, context, entityId, item);
    } catch (error) {
      if (!(error instanceof Error) || !isValueRefusal(error)) throw error;
      throw new ORPCError('BAD_REQUEST', {
        message: error.message,
        data: { field_errors: { [valueKey(item)]: error.message } }
      });
    }
  }
};

/** Keeps the source of values a draft held already; a value its author changed is theirs. */
export const keepSources = <T extends Address & { value?: unknown }>(
  inputs: readonly T[],
  held: readonly ChangeRequestItemDb[]
) => {
  const before = new Map(held.map(item => [valueKey(item), item]));
  return inputs.map(input => {
    const item = before.get(valueKey(input));
    return item !== undefined && isDeepStrictEqual(item.value ?? null, input.value ?? null)
      ? { ...input, source: item.source, raw_ref: item.raw_ref }
      : input;
  });
};
