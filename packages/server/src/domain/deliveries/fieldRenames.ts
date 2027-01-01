import { renameFields } from '@hyllahq/api-types/channelTemplate';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { ExportedEntity } from '../variants/flattenExport';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

type Fields = Pick<ChannelDb, 'attribute_mappings' | 'templates'>;

const mappedNames = ({ attribute_mappings }: Fields) =>
  new Map(attribute_mappings.map(mapping => [mapping.attribute_id, mapping.target_field]));

const fieldNames = ({ attribute_mappings, templates }: Fields) =>
  new Set([...attribute_mappings, ...templates].map(({ target_field }) => target_field));

/**
 * The fields of a channel that go by another name after a change, by their old one. An attribute
 * goes by its id when it is not mapped. A template has nothing but its name to know it by, so it is
 * taken to be renamed when it is the only one that is different.
 */
export const renamedFields = (before: Fields, after: Fields): Map<string, string> => {
  const renames = new Map<string, string>();
  const [had, has] = [mappedNames(before), mappedNames(after)];
  for (const id of new Set([...had.keys(), ...has.keys()])) {
    const [from, to] = [had.get(id) ?? id, has.get(id) ?? id];
    if (from !== to) renames.set(from, to);
  }
  if (before.templates.length === after.templates.length) {
    const changed = before.templates.flatMap(({ target_field: from }, index) => {
      const to = after.templates[index]!.target_field;
      return from === to ? [] : [[from, to] as const];
    });
    const names = new Set(before.templates.map(({ target_field }) => target_field));
    if (changed.length === 1 && !names.has(changed[0]![1])) renames.set(...changed[0]!);
  }
  return renames;
};

const byField = <T extends { field: string; of?: 'column' | undefined }>(items: readonly T[]) => [
  ...new Map(items.map(item => [`${item.of ?? 'field'} ${item.field}`, item])).values()
];

/** The target with its settings about the renamed fields under their new names. */
export const withRenamedFields = (
  target: DeliveryTargetDb,
  renames: ReadonlyMap<string, string>,
  channel: Fields
): DeliveryTargetDb => {
  const named = (field: string) => renames.get(field) ?? field;
  const namedOrNull = (field: string | null) => (field === null ? null : named(field));
  // What was renamed before is now under its latest name
  const known = new Map(
    Object.entries(target.renamed_fields ?? {}).map(([from, to]) => [from, named(to)])
  );
  for (const [from, to] of renames) known.set(from, to);
  const current = fieldNames(channel);
  const past = [...known].filter(([from, to]) => from !== to && !current.has(from));
  const { output_template, amazon, fast_path } = target;
  const fields = new Set(fast_path?.fields.map(named));
  return {
    ...target,
    output_template:
      output_template?.map(column => {
        const { name, source } = column;
        if (source.type === 'field') {
          return { ...column, source: { ...source, field: named(source.field) } };
        }
        if (source.type === 'template') {
          return {
            ...column,
            source: { ...source, template: renameFields(source.template, named) }
          };
        }
        // It went by its name, under which the field is no longer found
        return source.type === 'automatic' && renames.has(name) && !current.has(name)
          ? { ...column, source: { type: 'field' as const, field: named(name) } }
          : column;
      }) ?? null,
    validation_rules: byField(
      target.validation_rules.map(rule =>
        rule.of === 'column' ? rule : { ...rule, field: named(rule.field) }
      )
    ),
    amazon: amazon && {
      ...amazon,
      sku_field: namedOrNull(amazon.sku_field),
      price_field: namedOrNull(amazon.price_field),
      stock_field: namedOrNull(amazon.stock_field)
    },
    fast_path: fast_path && {
      ...fast_path,
      fields: [...fields],
      key_fields: [...new Set(fast_path.key_fields.map(named))].filter(field => !fields.has(field))
    },
    renamed_fields: past.length === 0 ? null : Object.fromEntries(past)
  };
};

/** The items of the fields under their current names; `values` tells which names are taken. */
const renameIn = <T>(
  items: Record<string, T>,
  renamed: Record<string, string>,
  values: Record<string, unknown> = items
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(items).map(([field, value]) => {
      const now = Object.hasOwn(renamed, field) ? renamed[field]! : field;
      return [Object.hasOwn(values, now) ? field : now, value];
    })
  );

/**
 * A row that was stored, in a release or as what the target holds, with its fields under the names
 * that the settings of the target use now.
 */
export const inCurrentNames =
  ({ renamed_fields: renamed }: Pick<DeliveryTargetDb, 'renamed_fields'>) =>
  (row: ExportedEntity): ExportedEntity =>
    renamed == null
      ? row
      : {
          ...row,
          values: renameIn(row.values, renamed),
          ...(row.links && { links: renameIn(row.links, renamed, row.values) }),
          ...(row.texts && { texts: renameIn(row.texts, renamed, row.values) }),
          ...(row.parent && {
            parent: { ...row.parent, values: renameIn(row.parent.values, renamed) }
          })
        };

/** What a target holds, with its fields under their current names. */
export const heldInCurrentNames = <T extends { row: ExportedEntity }>(
  target: Pick<DeliveryTargetDb, 'renamed_fields'>,
  held: readonly T[]
): T[] => {
  const current = inCurrentNames(target);
  return held.map(listing => ({ ...listing, row: current(listing.row) }));
};
