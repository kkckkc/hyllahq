import { scopeKey, scopeOfAddress } from '../values/valueScope';
import { normalizeGtin, type DigitalLinkParts } from '@hyllahq/api-types/gs1DigitalLink';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelPassportDb } from './db/passportDatabase';
import { buildPublicPassport } from './passportService';

/** Not scoped and not localized: the address of a value of a Digital Link attribute. */
const ADDRESS = scopeOfAddress({});

type LinkAttributes = { gtin: string; batch: string | null; serial: string | null };

/** The ids of the attributes the passport names, or null when it names no usable GTIN attribute. */
const linkAttributesOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  passport: ChannelPassportDb
): Promise<LinkAttributes | null> => {
  if (passport.gtin_attribute === null) return null;
  const attributes = await db.attributes.listAttributes(workspaceId, false);
  const idOf = (code: string | null) =>
    code === null ? null : (attributes.find(attribute => attribute.code === code)?.id ?? null);
  const gtin = idOf(passport.gtin_attribute);
  return gtin === null
    ? null
    : { gtin, batch: idOf(passport.batch_attribute), serial: idOf(passport.serial_attribute) };
};

const textAt = (resolved: Record<string, Record<string, unknown>>, id: string | null) => {
  const value = id === null ? undefined : resolved[id]?.[scopeKey(ADDRESS)];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

/**
 * The GTIN, batch and serial of a record, as the passport's attributes hold them: null when it
 * has no valid GTIN. A batch or serial that is too long for a Digital Link is left to the caller
 * to refuse, through `digitalLinkPath`.
 */
export const linkPartsOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  passport: ChannelPassportDb,
  entityId: string
): Promise<DigitalLinkParts | null> => {
  const attributes = await linkAttributesOf(db, workspaceId, passport);
  if (attributes === null) return null;
  const resolved = (await db.values.getResolved(workspaceId, entityId)) ?? {};
  const written = textAt(resolved, attributes.gtin);
  const gtin = written === undefined ? null : normalizeGtin(written);
  if (gtin === null) return null;
  return {
    gtin,
    batch: textAt(resolved, attributes.batch) ?? null,
    serial: textAt(resolved, attributes.serial) ?? null
  };
};

/** Every way a GTIN is written: its 14 digits and the shorter GTINs it is padded from. */
const writings = (gtin14: string) =>
  [14, 13, 12, 8]
    .map(length => gtin14.slice(14 - length))
    .filter(
      candidate => candidate.length === 14 || /^0*$/.test(gtin14.slice(0, 14 - candidate.length))
    )
    .filter(candidate => normalizeGtin(candidate) === gtin14);

/** The records that set the GTIN themselves, however they write it, in the order they are tried. */
const recordsWithGtin = async (
  db: DatabaseAdapter,
  workspaceId: string,
  attributeId: string,
  gtin14: string
): Promise<string[]> => {
  const records = new Set<string>();
  for (const written of writings(gtin14)) {
    for (const id of await db.values.listEntityIdsWithValue(
      workspaceId,
      attributeId,
      ADDRESS,
      written
    )) {
      records.add(id);
    }
  }
  return [...records].sort();
};

/**
 * The GTIN of a record when it alone has it, so that a Digital Link with it leads to the record.
 * Null when it has none that is valid, inherits it or shares it with another record.
 */
export const ownGtin = async (
  db: DatabaseAdapter,
  workspaceId: string,
  passport: ChannelPassportDb,
  recordId: string
): Promise<string | null> => {
  const attributes = await linkAttributesOf(db, workspaceId, passport);
  const parts = await linkPartsOf(db, workspaceId, passport, recordId);
  if (attributes === null || parts === null) return null;
  const records = await recordsWithGtin(db, workspaceId, attributes.gtin, parts.gtin);
  return records.length === 1 && records[0] === recordId ? parts.gtin : null;
};

/** The serial item of a record that a Digital Link names, when the channel publishes it. */
const resolveItem = async (
  db: DatabaseAdapter,
  workspaceId: string,
  channelCode: string,
  record: string,
  serial: string,
  batch: string | undefined
): Promise<string | null> => {
  const lot = await db.lots.findByCode(workspaceId, record, 'serial', serial);
  if (lot === null) return null;
  const found = await buildPublicPassport(db, workspaceId, channelCode, record, undefined, lot.id);
  if (found === null) return null;
  return batch === undefined || found.item?.batch?.code === batch ? lot.id : null;
};

/**
 * The record of a public passport channel a Digital Link stands for, or null: the channel has no
 * passport, it is not public, nothing has the GTIN (and batch and serial, when the link has
 * them and the channel holds them) or the record is not one the passport publishes. Records are
 * found by the value they set themselves, so a GTIN is set where the record is published. On a
 * channel with passports of serial items, a link with a serial stands for one of those.
 */
export const resolveDigitalLink = async (
  db: DatabaseAdapter,
  workspaceId: string,
  channelCode: string,
  link: { gtin: string; batch?: string; serial?: string }
): Promise<{ record: string; item?: string; passport: ChannelPassportDb } | null> => {
  const passport = await db.passports.getPassport(workspaceId, channelCode);
  if (passport === null || !passport.public) return null;
  const attributes = await linkAttributesOf(db, workspaceId, passport);
  if (attributes === null) return null;
  if (passport.serial_items && link.serial !== undefined) {
    for (const record of await recordsWithGtin(db, workspaceId, attributes.gtin, link.gtin)) {
      const item = await resolveItem(db, workspaceId, channelCode, record, link.serial, link.batch);
      if (item !== null) return { record, item, passport };
    }
    return null;
  }
  // A qualifier the link has but the channel does not hold cannot be matched
  if (
    (link.batch !== undefined && attributes.batch === null) ||
    (link.serial !== undefined && attributes.serial === null)
  ) {
    return null;
  }

  for (const record of await recordsWithGtin(db, workspaceId, attributes.gtin, link.gtin)) {
    const resolved = (await db.values.getResolved(workspaceId, record)) ?? {};
    if (textAt(resolved, attributes.batch) !== link.batch) continue;
    if (textAt(resolved, attributes.serial) !== link.serial) continue;
    if ((await buildPublicPassport(db, workspaceId, channelCode, record)) !== null) {
      return { record, passport };
    }
  }
  return null;
};
