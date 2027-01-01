import { attributeFieldName } from '@hyllahq/api-types/attributeFieldName';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { ChannelDb } from '../locales/db/localesDatabase';

/** What the attributes that a channel has not named are sent as, by their id. */
export type FieldNames = ReadonlyMap<string, string>;

export const NO_FIELD_NAMES: FieldNames = new Map();

/** The columns that files have besides the fields. */
const FIXED_COLUMNS = ['operation', 'entity_id', 'level', 'category_id', 'category_path'];

/** The name, with a number when it is taken. */
export const freeName = (name: string, taken: ReadonlySet<string>) => {
  let free = name;
  for (let number = 2; taken.has(free); number++) free = `${name}_${number}`;
  return free;
};

/**
 * Names the attributes that the channel has not named by their code. The channel's own names win.
 * Takes all attributes, also archived ones: the oldest gets its name first, so that one added later
 * never changes what another is sent as.
 */
export const fieldNamesOf = (
  { attribute_mappings, templates }: Pick<ChannelDb, 'attribute_mappings' | 'templates'>,
  attributes: readonly Pick<AttributeDb, 'id' | 'code' | 'created_at'>[]
): FieldNames => {
  const mapped = new Set(attribute_mappings.map(mapping => mapping.attribute_id));
  const taken = new Set([
    ...FIXED_COLUMNS,
    ...[...attribute_mappings, ...templates].map(({ target_field }) => target_field)
  ]);
  const names = new Map<string, string>();
  const oldestFirst = attributes.toSorted(
    (a, b) =>
      a.created_at.getTime() - b.created_at.getTime() ||
      (a.code < b.code ? -1 : Number(a.code > b.code))
  );
  for (const { id, code } of oldestFirst) {
    if (mapped.has(id)) continue;
    const name = freeName(attributeFieldName(code), taken);
    taken.add(name);
    names.set(id, name);
  }
  return names;
};

export const loadFieldNames = async (db: DatabaseAdapter, channel: ChannelDb) =>
  fieldNamesOf(channel, await db.attributes.listAttributes(channel.workspace_id, true));

/**
 * What each key of exported values is sent as. A field that the channel had when a row was stored,
 * but has no longer, gives way to an attribute that has its name now.
 */
export const sentNames = (names: FieldNames, keys: Iterable<string>): FieldNames => {
  const all = [...new Set(keys)].sort();
  const ofAttributes = new Set(names.values());
  const taken = new Set([
    ...ofAttributes,
    ...all.filter(key => !names.has(key) && !ofAttributes.has(key))
  ]);
  return new Map(
    all.map(key => {
      const known = names.get(key) ?? (ofAttributes.has(key) ? undefined : key);
      if (known !== undefined) return [key, known];
      const name = freeName(key, taken);
      taken.add(name);
      return [key, name];
    })
  );
};

/** The rows with their values under the names they are sent as. */
export const withSentNames = <T extends { values: Record<string, unknown> | null }>(
  rows: readonly T[],
  names: FieldNames
): T[] => {
  if (names.size === 0) return [...rows];
  const sent = sentNames(
    names,
    rows.flatMap(row => Object.keys(row.values ?? {}))
  );
  return rows.map(row => ({
    ...row,
    values:
      row.values &&
      Object.fromEntries(Object.entries(row.values).map(([key, value]) => [sent.get(key)!, value]))
  }));
};
