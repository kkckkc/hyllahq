import type { DatabaseAdapter } from '../../db/database';
import type { LotDb } from '../lots/db/lotsDatabase';
import { UI_SOURCE } from '@hyllahq/api-types/attributeOwnership';
import { resolveValue } from '../values/resolveValue';
import type { ExportShaping } from '../variants/flattenExport';

/** A serial item of a record with the batch it belongs to, when it has one. */
export type PassportItemLot = { lot: LotDb; batch: LotDb | null };

/** The serial items with their batches; items of one batch share a single lookup. */
export const withBatches = async (
  db: DatabaseAdapter,
  workspaceId: string,
  lots: readonly LotDb[]
): Promise<PassportItemLot[]> => {
  const batches = new Map<string, LotDb | null>();
  for (const { parent_lot_id: id } of lots) {
    if (id !== null && !batches.has(id)) batches.set(id, await db.lots.getLot(workspaceId, id));
  }
  return lots.map(lot => ({
    lot,
    batch: lot.parent_lot_id === null ? null : (batches.get(lot.parent_lot_id) ?? null)
  }));
};

/** An active serial item of the record, or null. */
export const findItem = async (
  db: DatabaseAdapter,
  workspaceId: string,
  recordId: string,
  itemId: string
): Promise<PassportItemLot | null> => {
  const lot = await db.lots.getLot(workspaceId, itemId);
  if (lot?.entity_id !== recordId || lot.kind !== 'serial' || lot.status !== 'active') return null;
  return (await withBatches(db, workspaceId, [lot]))[0]!;
};

/** One page of the active serial items of a record in id order. */
export const listItems = async (
  db: DatabaseAdapter,
  workspaceId: string,
  recordId: string,
  { after, limit }: { after?: string | undefined; limit: number }
): Promise<{ items: PassportItemLot[]; next: string | null }> => {
  const lots = await db.lots.list(workspaceId, {
    entity_id: recordId,
    kind: 'serial',
    status: 'active',
    limit: limit + 1,
    ...(after === undefined ? {} : { after })
  });
  const page = lots.slice(0, limit);
  return {
    items: await withBatches(db, workspaceId, page),
    next: lots.length > limit ? page.at(-1)!.id : null
  };
};

/**
 * The values, by attribute id, that a serial item has of its own or from its batch, as the channel
 * reads them: resolved as values of a record are, with the batch as the parent of the item. Those
 * of attributes that its kind of lot no longer carries are left out.
 */
export const itemValues = async (
  db: DatabaseAdapter,
  { channel, locale, locales, attributes }: ExportShaping,
  { lot, batch }: PassportItemLot
): Promise<Map<string, unknown>> => {
  const workspaceId = channel.workspace_id;
  const lots = batch === null ? [lot] : [lot, batch];
  const carried = new Map<string, Set<string>>();
  for (const { id, kind } of lots) {
    carried.set(id, new Set(await db.lots.listKindAttributeIds(workspaceId, kind)));
  }
  const candidates = (
    await db.lots.listValues(
      workspaceId,
      lots.map(({ id }) => id)
    )
  )
    .filter(
      value =>
        carried.get(value.lot_id)?.has(value.attribute_id) &&
        attributes.get(value.attribute_id)?.archived === false
    )
    .map(value => ({
      attribute_id: value.attribute_id,
      entity_id: value.lot_id,
      locale: value.locale,
      catalog: '',
      channel: value.channel,
      source: UI_SOURCE,
      state: 'active' as const,
      value: value.value
    }));
  const values = new Map<string, unknown>();
  for (const attributeId of new Set(candidates.map(candidate => candidate.attribute_id))) {
    const resolved = resolveValue({
      chain: lots.map(({ id }) => id),
      candidates: candidates.filter(candidate => candidate.attribute_id === attributeId),
      locale,
      catalog: '',
      channel: channel.code,
      fallbacks: locales,
      // Lots have a single source, which the ownership of the attribute says nothing about
      rank: () => 0
    });
    if (resolved !== null) values.set(attributeId, resolved.value);
  }
  return values;
};
