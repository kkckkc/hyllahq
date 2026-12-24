import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import {
  channelEntities,
  entitiesAtLevel,
  exportEntityValues,
  exportExtras,
  loadExportShaping
} from '../variants/flattenExport';
import { entityChain } from '../values/valueService';
import type { ChannelPassportDb } from './db/passportDatabase';
import { findItem, itemValues, type PassportItemLot } from './itemPassportService';

export type Passport = {
  record: string;
  channel: string;
  locale: string;
  /** The channel's fields: those of its attribute mappings and templates, nothing else. */
  data: Record<string, unknown>;
  images?: string[];
};

/** How the page shows a field of the passport; a field without one is shown by its name. */
export type PassportField = {
  label: string;
  type: string;
  config: unknown;
  /** Whether the channel replaces values by its own, which are shown as they are */
  replaced: boolean;
};

/** The record as the channel publishes it, or null when it is not one that the channel does. */
export const publishedRecord = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  recordId: string
) => {
  const chain = await entityChain(db, channel.workspace_id, recordId).catch(() => null);
  const rootId = chain?.at(-1);
  if (rootId === undefined) return null;
  const entities = await channelEntities(db, channel, undefined, [rootId]);
  return (
    entitiesAtLevel(entities, channel.syndication_level ?? 0).find(
      ({ entity }) => entity.id === recordId
    ) ?? null
  );
};

/**
 * The passport of one record at a public passport channel, or null when there is none: the
 * channel does not publish passports or not publicly, the record is unknown, archived, outside the
 * channel's catalog or not at the level the channel syndicates, or the locale is not the channel's.
 *
 * Values of attributes the channel does not map are never part of it, as the export would give them
 * under their attribute id.
 *
 * With an item, it is the passport of that serial item of the record: the same data, with the values
 * the item or its batch has in place of those of the record. Null too when the channel does not
 * publish items, or the item is archived or not one of the record.
 */
export const buildPublicPassport = async (
  db: DatabaseAdapter,
  workspaceId: string,
  channelCode: string,
  recordId: string,
  requestedLocale?: string,
  itemId?: string
): Promise<{
  passport: Passport;
  fields: ReadonlyMap<string, PassportField>;
  settings: ChannelPassportDb;
  item: PassportItemLot | null;
} | null> => {
  const passport = await db.passports.getPassport(workspaceId, channelCode);
  if (passport === null || !passport.public) return null;
  if (itemId !== undefined && !passport.serial_items) return null;
  const channel = await db.locales.getChannel(workspaceId, channelCode);
  if (channel === null) return null;
  const locale = requestedLocale ?? channel.locale_codes[0] ?? '';
  if (locale !== '' && !channel.locale_codes.includes(locale)) return null;

  const item = itemId === undefined ? null : await findItem(db, workspaceId, recordId, itemId);
  if (itemId !== undefined && item === null) return null;
  const exported = await publishedRecord(db, channel, recordId);
  if (exported === null) return null;

  const shaping = await loadExportShaping(db, channel, locale);
  const values = await exportEntityValues(
    db,
    shaping,
    recordId,
    undefined,
    item === null ? undefined : await itemValues(db, shaping, item)
  );
  const fields = new Set([
    ...channel.attribute_mappings.map(mapping => mapping.target_field),
    ...channel.templates.map(template => template.target_field)
  ]);
  const data = Object.fromEntries(Object.entries(values).filter(([field]) => fields.has(field)));
  const { images } = await exportExtras(db, shaping, recordId, exported.rootId);
  const mapped = channel.attribute_mappings.flatMap(mapping => {
    const attribute = shaping.attributes.get(mapping.attribute_id);
    if (attribute === undefined) return [];
    const { label, type, config } = attribute;
    const replaced =
      Object.keys(mapping.value_map).length > 0 ||
      Object.keys(mapping.locale_value_maps).length > 0;
    return [[mapping.target_field, { label, type, config, replaced }] as const];
  });
  return {
    passport: {
      record: recordId,
      channel: channelCode,
      locale,
      data,
      ...(images ? { images } : {})
    },
    fields: new Map(mapped),
    settings: passport,
    item
  };
};
