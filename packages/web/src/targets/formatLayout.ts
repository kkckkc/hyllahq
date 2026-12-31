import type { ChannelAssetConfig } from '@hyllahq/api-types/assetDeliveryContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryFormat } from '@hyllahq/api-types/deliveriesContract';
import {
  attributeNamesOf,
  type Fill,
  FILLED,
  hasSetAttributes,
  type RequiredWhen,
  REQUIREMENTS,
  type SetFormat
} from '@hyllahq/api-types/formatAttributes';
import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import {
  columnRow,
  type ColumnRow,
  type ExportField,
  hasParts,
  suggestedColumns
} from '../channels/deliveryTemplateDraft';

/** What an attribute is to its format; the rows of a layout are in this order. */
const GROUPS = ['required', 'sometimes', 'filled', 'optional'] as const;
export type AttributeGroup = (typeof GROUPS)[number];

type FixedAttribute = {
  group: Exclude<AttributeGroup, 'optional'>;
  /** When it is required, for one that only some products need */
  when?: RequiredWhen;
  /** The attributes of which one set is enough, for one that is in such a set */
  options?: readonly (readonly string[])[];
};

const fixedAttributesOf = (format: SetFormat) => {
  const fixed = new Map<string, FixedAttribute>();
  for (const need of REQUIREMENTS[format]) {
    if (need.type === 'one_of') {
      const { options } = need;
      for (const name of options.flat()) fixed.set(name, { group: 'required', options });
    } else if (need.type === 'always') fixed.set(need.name, { group: 'required' });
    else fixed.set(need.name, { group: 'sometimes', when: need.when });
  }
  for (const name of Object.keys(FILLED[format])) {
    if (!fixed.has(name)) fixed.set(name, { group: 'filled' });
  }
  return fixed;
};

/** The attribute that a layout always shows, or null for one that is added and removed. */
export const fixedAttribute = (format: SetFormat, name: string) =>
  fixedAttributesOf(format).get(name) ?? null;

export const groupOf = (format: SetFormat, name: string): AttributeGroup =>
  fixedAttribute(format, name)?.group ?? 'optional';

/**
 * The rows of a layout: every attribute that the format requires or HyllaHQ fills in, and the others
 * that are sent. A layout that nobody has changed, which is null, sends the fields of the channel by
 * their names. One that was saved without an attribute sends no field for it.
 */
export const layoutRows = (
  format: SetFormat,
  columns: readonly ColumnRow[] | null,
  fields: readonly ExportField[]
): ColumnRow[] => {
  const fixed = fixedAttributesOf(format);
  const saved = columns ?? [];
  const position = (name: string) => {
    const index = saved.findIndex(row => row.name === name);
    return index === -1 ? saved.length : index;
  };
  const always = [...fixed]
    .toSorted(
      ([a, one], [b, other]) =>
        GROUPS.indexOf(one.group) - GROUPS.indexOf(other.group) || position(a) - position(b)
    )
    .map(
      ([name]) =>
        saved.find(row => row.name === name) ??
        // An id of its own that stays the same, as the rows are made again each time
        columnRow({ id: `attribute-${name}`, name, type: columns === null ? 'automatic' : 'none' })
    );
  const names = attributeNamesOf(format) ?? [];
  const others =
    columns === null
      ? fields
          .filter(({ key }) => names.includes(key) && !fixed.has(key))
          .map(({ key }) => columnRow({ id: `attribute-${key}`, name: key, field: key }))
      : columns.filter(row => !always.includes(row));
  return [...always, ...others];
};

/** What the channel has for HyllaHQ to fill attributes with. */
export const fillsOf = (
  channel: Pick<Channel, 'category_trees'>,
  assets: Pick<ChannelAssetConfig, 'public_images' | 'renditions'>,
  trees: readonly { code: string; source: TaxonomySource | null }[]
): ReadonlySet<Fill> => {
  const linked = channel.category_trees
    .filter(({ role }) => role === 'classification')
    .map(({ tree_code }) => tree_code);
  // The first of them is the one that is exported
  const taxonomy = trees
    .filter(({ code, source }) => source !== null && linked.includes(code))
    .toSorted((a, b) => (a.code < b.code ? -1 : 1))[0]?.source;
  return new Set<Fill>([
    'record_id',
    'variant_group',
    'has_variants',
    'variant_options',
    ...(assets.public_images && assets.renditions.length > 0
      ? (['main_image', 'other_images'] as const)
      : []),
    ...(taxonomy ? (['channel_category'] as const) : []),
    ...(taxonomy === 'google' ? (['google_category'] as const) : []),
    ...(taxonomy === 'etim' ? (['etim_class'] as const) : []),
    ...(taxonomy === 'gpc' ? (['gpc_brick'] as const) : [])
  ]);
};

/** The fills that go before what is chosen, as the category of a record does in these formats. */
const FIRST: readonly Fill[] = ['etim_class', 'gpc_brick'];

export type Layout = {
  format: SetFormat;
  rows: readonly ColumnRow[];
  fields: readonly ExportField[];
  /** Undefined until it is known */
  fills: ReadonlySet<Fill> | undefined;
};

export type RowSource =
  | { type: 'field'; field: ExportField }
  | { type: 'fill'; fill: Fill }
  /** Something else that was chosen, such as a fixed text */
  | { type: 'other' }
  /** Attributes nested in it have columns of their own */
  | { type: 'parts' }
  | { type: 'missing' };

/** Where the value of an attribute comes from, as it is when the target is delivered to. */
export const sourceOf = (
  { format, rows, fields, fills }: Layout,
  row: Pick<ColumnRow, 'name' | 'type' | 'field' | 'value'>
): RowSource => {
  const own = FILLED[format][row.name];
  const fill =
    own !== undefined && fills?.has(own) ? { type: 'fill' as const, fill: own } : undefined;
  if (fill !== undefined && FIRST.includes(fill.fill)) return fill;
  const isField = row.type === 'field' || row.type === 'automatic';
  if (!isField && row.type !== 'none') {
    if (row.type !== 'text' || row.value.trim() !== '') return { type: 'other' };
    return fill ?? { type: 'missing' };
  }
  if (row.type !== 'field' && hasParts(rows, row.name)) return { type: 'parts' };
  const key = row.type === 'field' ? row.field : row.name;
  const field = isField ? fields.find(one => one.key === key) : undefined;
  if (field !== undefined) return { type: 'field', field };
  return fill ?? { type: 'missing' };
};

/**
 * The attributes that every product needs and that nothing is sent for. Of sets of which one is
 * enough, those that the most complete one lacks. Undefined until it is known.
 */
export const missingAttributes = (layout: Layout): string[] | undefined => {
  if (layout.fills === undefined) return undefined;
  const isMissing = (name: string) => {
    const row = layout.rows.find(one => one.name === name) ?? columnRow({ name, type: 'none' });
    return sourceOf(layout, row).type === 'missing';
  };
  return REQUIREMENTS[layout.format].flatMap(need => {
    if (need.type === 'sometimes') return [];
    if (need.type === 'always') return isMissing(need.name) ? [need.name] : [];
    return need.options
      .map(option => option.filter(isMissing))
      .reduce((least, lacks) => (lacks.length < least.length ? lacks : least));
  });
};

/** The rows whose place is still open: no field goes to them. */
const openRows = (rows: readonly ColumnRow[], fields: readonly ExportField[]) =>
  rows.filter(
    ({ name, type }) =>
      type === 'none' || (type === 'automatic' && !fields.some(({ key }) => key === name))
  );

/** The fields with a name that the format knows and that are not sent. */
export const suggestedFields = (
  format: DeliveryFormat,
  rows: readonly ColumnRow[],
  fields: readonly ExportField[]
) => {
  const open = openRows(rows, fields);
  return suggestedColumns(
    rows.filter(row => !open.includes(row)),
    fields,
    attributeNamesOf(format)
  );
};

/** The rows with a field sent: in the row that has its name, or in one of its own. */
export const withField = (rows: readonly ColumnRow[], { key, name }: ExportField): ColumnRow[] =>
  rows.some(row => row.name === name)
    ? rows.map(row =>
        row.name === name ? { ...row, type: 'field' as const, field: key, part: null } : row
      )
    : [...rows, columnRow({ name, field: key })];

/** The rows without those that are broken; an attribute that is always shown is only let go of. */
export const withoutBroken = (
  format: DeliveryFormat,
  rows: readonly ColumnRow[],
  broken: readonly ColumnRow[]
) =>
  rows.flatMap(row => {
    if (!broken.includes(row)) return [row];
    return hasSetAttributes(format) && fixedAttribute(format, row.name) !== null
      ? [{ ...row, type: 'automatic' as const, field: '', part: null }]
      : [];
  });

/** The rows that another format can take: those without a source go by names of the format. */
export const rowsForFormat = (rows: readonly ColumnRow[] | null, format: DeliveryFormat) => {
  const names = attributeNamesOf(format);
  const kept =
    rows?.filter(
      ({ name, type }) => type !== 'none' && (type !== 'automatic' || names?.includes(name))
    ) ?? [];
  return kept.length === 0 ? null : kept;
};
