import type { ChannelAssetConfig } from './assetDeliveryContract';
import { fieldsOfTemplate } from './channelTemplate';
import type { Channel } from './channelsContract';
import type { DeliveryTemplateColumn } from './deliveriesContract';
import { type Fill, FILLED, REQUIREMENTS, type SetFormat } from './formatAttributes';
import type { TaxonomySource } from './taxonomiesContract';

/** What the channel has to fill attributes with. */
export const fillsOf = (
  { category_trees }: { category_trees: readonly Channel['category_trees'][number][] },
  assets: Pick<ChannelAssetConfig, 'public_images'> & { renditions: readonly unknown[] },
  trees: readonly { code: string; source: TaxonomySource | null }[]
): ReadonlySet<Fill> => {
  const linked = category_trees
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

export type SourceContext = {
  format: SetFormat;
  /** Null for a layout nobody has changed, which sends the fields of the channel by their names */
  template: readonly DeliveryTemplateColumn[] | null;
  /** The names of the fields in the export of the channel */
  fields: ReadonlySet<string>;
  /** Undefined until it is known */
  fills: ReadonlySet<Fill> | undefined;
};

export type AttributeSource =
  | { type: 'field'; field: string }
  | { type: 'fill'; fill: Fill }
  /** Something else that was chosen, such as a fixed text or a template */
  | { type: 'other' }
  /** Attributes nested in it have columns of their own */
  | { type: 'parts' }
  | { type: 'missing' };

/**
 * Where the value of an attribute comes from when the target is delivered to. `source` is that of
 * its column, and null for an attribute that has none.
 */
export const attributeSource = (
  { format, template, fields, fills }: SourceContext,
  name: string,
  source: DeliveryTemplateColumn['source'] | null
): AttributeSource => {
  const own = FILLED[format][name];
  const fill =
    own !== undefined && fills?.has(own) ? { type: 'fill' as const, fill: own } : undefined;
  if (fill !== undefined && FIRST.includes(fill.fill)) return fill;
  const nothing = fill ?? { type: 'missing' as const };
  if (source?.type === 'text' && source.value.trim() === '') return nothing;
  if (source?.type === 'template') {
    const read = fieldsOfTemplate(source.template);
    return read.length > 0 && !read.some(field => fields.has(field)) ? nothing : { type: 'other' };
  }
  if (source !== null && source.type !== 'field' && source.type !== 'automatic') {
    return { type: 'other' };
  }
  if (source?.type !== 'field' && template?.some(column => column.name.startsWith(`${name}.`))) {
    return { type: 'parts' };
  }
  if (source === null) return nothing;
  const field = source.type === 'field' ? source.field : name;
  return fields.has(field) ? { type: 'field', field } : nothing;
};

/**
 * The attributes that every product needs and that nothing is sent for. Of sets of which one is
 * enough, those that the most complete one lacks. Undefined until it is known.
 */
export const missingAttributes = (context: SourceContext): string[] | undefined => {
  const { format, template, fills } = context;
  if (fills === undefined) return undefined;
  const isMissing = (name: string) => {
    const source =
      template === null
        ? { type: 'automatic' as const }
        : (template.find(column => column.name === name)?.source ?? null);
    return attributeSource(context, name, source).type === 'missing';
  };
  return REQUIREMENTS[format].flatMap(need => {
    if (need.type === 'sometimes') return [];
    if (need.type === 'always') return isMissing(need.name) ? [need.name] : [];
    return need.options
      .map(option => option.filter(isMissing))
      .reduce((least, lacks) => (lacks.length < least.length ? lacks : least));
  });
};
