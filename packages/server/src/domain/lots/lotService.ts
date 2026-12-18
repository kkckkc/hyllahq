import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import type { Lot, LotKind, LotValueInput } from '@hyllahq/api-types/lotsContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import type { DatabaseAdapter } from '../../db/database';
import { type AttributeDefinition, parseAttributeValue } from '../attributes/attributeValues';
import { findServerAttributeType } from '../attributes/serverAttributeTypes';
import type { LotDb } from './db/lotsDatabase';

/** A lot, or something written to it, that is refused. `code` follows the bulk result codes. */
export class LotError extends Error {
  constructor(
    readonly code: 'not_found' | 'invalid' | 'conflict',
    message: string,
    readonly fieldErrors?: Record<string, string>
  ) {
    super(message);
  }
}

const stored = (scope: string) => (scope === unscoped ? '' : scope);
const exposed = (scope: string) => (scope === '' ? unscoped : scope);

/** Lots with their identifiers and values, in the order given. */
export const toLots = async (
  db: DatabaseAdapter,
  workspaceId: string,
  lots: readonly LotDb[]
): Promise<Lot[]> => {
  if (lots.length === 0) return [];
  const ids = lots.map(lot => lot.id);
  const [values, identifiers] = await Promise.all([
    db.lots.listValues(workspaceId, ids),
    db.lots.listIdentifiers(workspaceId, ids)
  ]);
  return lots.map(lot => ({
    id: lot.id,
    kind: lot.kind,
    entity_id: lot.entity_id,
    code: lot.code,
    parent_lot_id: lot.parent_lot_id,
    status: lot.status,
    identifiers: identifiers
      .filter(identifier => identifier.lot_id === lot.id)
      .map(({ system, id }) => ({ system, id })),
    values: values
      .filter(value => value.lot_id === lot.id)
      .map(value => ({
        attribute_id: value.attribute_id,
        locale: exposed(value.locale),
        channel: exposed(value.channel),
        value: value.value
      })),
    created_at: lot.created_at.toISOString(),
    updated_at: lot.updated_at.toISOString()
  }));
};

const key = (value: Pick<LotValueInput, 'attribute_id' | 'locale' | 'channel'>) =>
  `${value.attribute_id}:${value.locale}:${value.channel}`;

/**
 * Writes values to a lot. Only attributes of the groups of the lot's kind may be written. Every
 * value is checked before any is saved; a refusal carries the message per value. Returns whether
 * anything changed.
 */
export const writeLotValues = async (
  db: DatabaseAdapter,
  workspaceId: string,
  lot: Pick<LotDb, 'id' | 'kind'>,
  values: readonly LotValueInput[],
  now: Date
): Promise<boolean> => {
  if (values.length === 0) return false;
  const allowed = new Set(await db.lots.listKindAttributeIds(workspaceId, lot.kind));
  const attributes = new Map(
    (await db.attributes.listAttributes(workspaceId, true)).map(attribute => [
      attribute.id,
      attribute
    ])
  );
  const existing = await db.lots.listValues(workspaceId, [lot.id]);
  const problems: Record<string, string> = {};
  const writes: {
    attributeId: string;
    locale: string;
    channel: string;
    value: unknown;
    number: number | null;
  }[] = [];
  const removals: { attributeId: string; locale: string; channel: string }[] = [];

  for (const input of values) {
    const attribute = attributes.get(input.attribute_id);
    const fail = (message: string) => {
      problems[key(input)] = message;
    };
    if (!attribute) {
      fail('Attribute not found');
      continue;
    }
    if (!allowed.has(attribute.id)) {
      fail(`Attribute '${attribute.code}' is not carried by ${lot.kind} records`);
      continue;
    }
    const locale = stored(input.locale);
    const channel = stored(input.channel);
    if (locale !== '' && !attribute.localizable) {
      fail(`Attribute '${attribute.code}' does not vary by locale`);
      continue;
    }
    if (channel !== '' && !attribute.scopable) {
      fail(`Attribute '${attribute.code}' does not vary by channel`);
      continue;
    }
    if (locale !== '' && !(await db.locales.getLocale(workspaceId, locale))) {
      fail(`Locale '${locale}' not found`);
      continue;
    }
    if (channel !== '' && !(await db.locales.getChannel(workspaceId, channel))) {
      fail(`Channel '${channel}' not found`);
      continue;
    }
    const current = existing.find(
      value =>
        value.attribute_id === attribute.id && value.locale === locale && value.channel === channel
    );
    if (input.value === null) {
      if (current) removals.push({ attributeId: attribute.id, locale, channel });
      continue;
    }
    try {
      const parsed = parseAttributeValue(
        { type: attribute.type, config: attribute.config } as AttributeDefinition,
        input.value,
        { previous: current?.value }
      );
      const problem = await findServerAttributeType(attribute.type)?.checkValue?.(
        db,
        workspaceId,
        parsed.value,
        attribute.config,
        current?.value
      );
      if (problem !== undefined) {
        fail(problem);
        continue;
      }
      if (current && isDeepStrictEqual(current.value, parsed.value)) continue;
      writes.push({
        attributeId: attribute.id,
        locale,
        channel,
        value: parsed.value,
        number: parsed.number
      });
    } catch (error) {
      if (!(error instanceof AttributeValueError)) throw error;
      fail(error.message);
    }
  }

  if (Object.keys(problems).length > 0) {
    throw new LotError('invalid', 'Some values are not valid', problems);
  }
  for (const write of writes) {
    await db.lots.setValue(
      workspaceId,
      {
        lot_id: lot.id,
        attribute_id: write.attributeId,
        locale: write.locale,
        channel: write.channel,
        value: write.value,
        number: write.number
      },
      now
    );
  }
  for (const removal of removals) {
    await db.lots.removeValue(
      workspaceId,
      lot.id,
      removal.attributeId,
      removal.locale,
      removal.channel
    );
  }
  return writes.length + removals.length > 0;
};

/** Attaches identifiers that the lot does not have yet; one that belongs to another lot is a conflict. */
export const addLotIdentifiers = async (
  db: DatabaseAdapter,
  workspaceId: string,
  lotId: string,
  identifiers: readonly { system: string; id: string }[]
): Promise<boolean> => {
  let added = false;
  for (const { system, id } of identifiers) {
    const owner = await db.lots.findByIdentifier(workspaceId, system, id);
    if (owner?.id === lotId) continue;
    if (owner) throw new LotError('conflict', `Identifier ${system}:${id} belongs to another lot`);
    await db.lots.addIdentifier(workspaceId, { lot_id: lotId, system, id });
    added = true;
  }
  return added;
};

/**
 * Creates a lot under a record. A serial item may name a batch of the same record as its parent.
 * Run in a transaction.
 */
export const createLot = async (
  db: DatabaseAdapter,
  workspaceId: string,
  input: {
    entity_id: string;
    kind: LotKind;
    code: string;
    parent_lot_id?: string | null;
    status?: LotDb['status'];
  },
  now: Date
): Promise<LotDb> => {
  if (!(await db.entities.getEntity(workspaceId, input.entity_id))) {
    throw new LotError('not_found', 'Entity not found');
  }
  if (await db.lots.findByCode(workspaceId, input.entity_id, input.kind, input.code)) {
    throw new LotError('conflict', `The record already has a ${input.kind} '${input.code}'`);
  }
  const parentId = input.parent_lot_id ?? null;
  if (parentId !== null) {
    const parent = await db.lots.getLot(workspaceId, parentId);
    if (
      parent?.entity_id !== input.entity_id ||
      parent.kind !== 'batch' ||
      input.kind !== 'serial'
    ) {
      throw new LotError('invalid', 'The parent of a serial item is a batch of the same record');
    }
  }
  const lot: LotDb = {
    id: randomUUID(),
    workspace_id: workspaceId,
    kind: input.kind,
    entity_id: input.entity_id,
    code: input.code,
    parent_lot_id: parentId,
    status: input.status ?? 'active',
    created_at: now,
    updated_at: now
  };
  await db.lots.createLot(lot);
  return lot;
};
