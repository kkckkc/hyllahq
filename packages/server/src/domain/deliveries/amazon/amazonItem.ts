import type { AmazonProductTypeMapping, AmazonSettings } from '@hyllahq/api-types/amazon';
import { findMarketplace } from '@hyllahq/api-types/amazon';
import type { ColumnSource } from '@hyllahq/api-types/deliveryColumns';
import type { ExportedEntity } from '../../variants/flattenExport';
import type { DeliveryTargetDb } from '../db/deliveriesDatabase';
import { type SchemaNode, SELECTORS } from './amazonSchema';

/** Our units, by the names Amazon gives them. */
const UNIT_NAMES: Record<string, string> = {
  kg: 'kilograms',
  g: 'grams',
  mg: 'milligrams',
  lb: 'pounds',
  oz: 'ounces',
  mm: 'millimeters',
  cm: 'centimeters',
  m: 'meters',
  in: 'inches',
  ft: 'feet',
  l: 'liters',
  ml: 'milliliters',
  W: 'watts',
  kW: 'kilowatts',
  V: 'volts'
};

const MAX_OTHER_IMAGES = 8;

type Measurement = { amount: number; unit: string };
type Price = { amount: string; currency: string };

const isMeasurement = (value: unknown): value is Measurement =>
  typeof value === 'object' && value !== null && 'amount' in value && 'unit' in value;

const isEmpty = (value: unknown) =>
  value == null || value === '' || (Array.isArray(value) && value.length === 0);

const sourceValue = (source: ColumnSource, entity: ExportedEntity): unknown => {
  switch (source.type) {
    case 'field':
      return Object.hasOwn(entity.values, source.field) ? entity.values[source.field] : undefined;
    case 'entity_id':
      return entity.entity_id;
    case 'level':
      return entity.level;
    case 'category_id':
      return entity.category?.external_id;
    case 'category_path':
      return entity.category?.path.join(' > ');
    case 'text':
      return source.value;
  }
};

const unitName = (unit: string, node: SchemaNode | undefined) => {
  const allowed = node?.enum;
  if (allowed?.includes(unit)) return unit;
  return UNIT_NAMES[unit] ?? unit;
};

const coerced = (value: unknown, node: SchemaNode | undefined): unknown => {
  if (node?.type === 'string' && (typeof value === 'number' || typeof value === 'boolean')) {
    return String(value);
  }
  if (typeof value !== 'string') return value;
  if ((node?.type === 'number' || node?.type === 'integer') && value.trim() !== '') {
    const number = Number(value);
    return Number.isFinite(number) ? number : value;
  }
  if (node?.type === 'boolean') {
    if (/^(true|yes)$/i.test(value)) return true;
    if (/^(false|no)$/i.test(value)) return false;
  }
  return value;
};

/** The properties of an entry that a value fills: its own, with the unit of a measurement. */
const filled = (
  value: unknown,
  properties: Record<string, SchemaNode>,
  key: string
): Record<string, unknown> =>
  isMeasurement(value)
    ? {
        [key]: coerced(value.amount, properties[key]),
        unit: unitName(value.unit, properties['unit'])
      }
    : { [key]: coerced(value, properties[key]) };

/** Sets a value below an entry, making the objects and lists the schema has on the way. */
const setPath = (
  entry: Record<string, unknown>,
  path: readonly string[],
  node: SchemaNode | undefined,
  value: unknown
) => {
  const [head, ...rest] = path as [string, ...string[]];
  const properties = node?.properties ?? {};
  const child = properties[head];
  if (rest.length === 0) {
    if (isMeasurement(value) && head === 'value') {
      Object.assign(entry, filled(value, properties, head));
      return;
    }
    const inner = (child?.items ?? child)?.properties;
    const wrapped = inner?.['value']
      ? filled(value, inner, 'value')
      : coerced(value, child?.items ?? child);
    entry[head] = child?.type === 'array' && !Array.isArray(wrapped) ? [wrapped] : wrapped;
    return;
  }
  const list = child?.type === 'array';
  const existing = entry[head] as Record<string, unknown> | Record<string, unknown>[] | undefined;
  const next = (Array.isArray(existing) ? existing[0] : existing) ?? {};
  entry[head] = list ? [next] : next;
  setPath(next, rest, list ? child.items : child, value);
};

export type AmazonRole =
  | { kind: 'single' }
  | { kind: 'parent'; theme: string }
  | { kind: 'child'; theme: string; parentSku: string };

export type ListingAttributes = {
  /** Everything but price and stock. */
  content: Record<string, unknown>;
  /** Price and stock, which can be changed on their own. */
  offer: Record<string, unknown>;
};

export const OFFER_ATTRIBUTES = {
  price: 'purchasable_offer',
  stock: 'fulfillment_availability'
} as const;

/** The price and stock of a record that is sold, as far as it has them. */
export const buildOffer = (
  entity: Pick<ExportedEntity, 'values'>,
  settings: AmazonSettings
): Record<string, unknown> => {
  const { marketplace_id } = settings;
  const { currency } = findMarketplace(marketplace_id)!;
  const offer: Record<string, unknown> = {};
  if (settings.price_field !== null) {
    const prices = [entity.values[settings.price_field]].flat() as (Price | null | undefined)[];
    const price = prices.find(one => one?.currency === currency);
    if (price) {
      offer[OFFER_ATTRIBUTES.price] = [
        {
          marketplace_id,
          currency,
          our_price: [{ schedule: [{ value_with_tax: Number(price.amount) }] }]
        }
      ];
    }
  }
  if (settings.stock_field !== null) {
    const stock = entity.values[settings.stock_field];
    const quantity = Number(isMeasurement(stock) ? stock.amount : stock);
    if (!isEmpty(stock) && Number.isFinite(quantity)) {
      offer[OFFER_ATTRIBUTES.stock] = [
        { fulfillment_channel_code: 'DEFAULT', quantity: Math.max(0, Math.floor(quantity)) }
      ];
    }
  }
  return offer;
};

export const buildListing = ({
  entity,
  mapping,
  schema,
  settings,
  role,
  publicAppUrl
}: {
  entity: ExportedEntity;
  mapping: AmazonProductTypeMapping;
  schema: SchemaNode;
  settings: AmazonSettings;
  role: AmazonRole;
  publicAppUrl?: string | undefined;
}): ListingAttributes => {
  const marketplace = findMarketplace(settings.marketplace_id)!;
  const marketplace_id = settings.marketplace_id;
  const properties = schema.properties ?? {};
  const content: Record<string, unknown> = {};

  if (role.kind !== 'single') {
    content['parentage_level'] = [{ marketplace_id, value: role.kind }];
    content['variation_theme'] = [{ name: role.theme }];
  }
  if (role.kind === 'child') {
    content['child_parent_sku_relationship'] = [
      { marketplace_id, child_relationship_type: 'variation', parent_sku: role.parentSku }
    ];
  }
  const node = entity.category?.source === 'amazon' ? entity.category.external_id : undefined;
  if (node !== undefined && properties['recommended_browse_nodes']) {
    content['recommended_browse_nodes'] = [{ marketplace_id, value: node }];
  }
  if (publicAppUrl) {
    for (const [index, path] of (entity.images ?? []).slice(0, MAX_OTHER_IMAGES + 1).entries()) {
      const name =
        index === 0 ? 'main_product_image_locator' : `other_product_image_locator_${index}`;
      if (properties[name]) {
        content[name] = [{ marketplace_id, media_location: `${publicAppUrl}${path}` }];
      }
    }
  }

  const selectors = (item: SchemaNode | undefined) => ({
    ...(item?.properties?.[SELECTORS[0]!] ? { marketplace_id } : {}),
    ...(item?.properties?.[SELECTORS[1]!] ? { language_tag: marketplace.language_tag } : {})
  });
  // The entry that the dotted columns of an attribute fill together
  const nested = new Map<string, Record<string, unknown>>();
  for (const { attribute, source } of mapping.columns) {
    const value = sourceValue(source, entity);
    if (isEmpty(value)) continue;
    const [name, ...path] = attribute.split('.') as [string, ...string[]];
    const item = properties[name]?.items;
    if (path.length > 0) {
      let entry = nested.get(name);
      if (entry === undefined) {
        entry = selectors(item);
        nested.set(name, entry);
        content[name] = [entry];
      }
      setPath(entry, path, item, Array.isArray(value) ? value[0] : value);
      continue;
    }
    const keys = Object.keys(item?.properties ?? {}).filter(key => !SELECTORS.includes(key));
    const key = keys.length === 0 || keys.includes('value') ? 'value' : keys[0]!;
    content[name] = [value].flat().map(one => ({
      ...filled(one, item?.properties ?? {}, key),
      ...(item ? selectors(item) : { marketplace_id })
    }));
  }

  // A parent is not sold, so it has neither price nor stock
  const offer = role.kind === 'parent' ? {} : buildOffer(entity, settings);
  return { content, offer };
};

/** The product type of a record: the one of its browse node, or the default. */
export const mappingOf = (settings: AmazonSettings, entity: ExportedEntity) => {
  const node = entity.category?.source === 'amazon' ? entity.category.external_id : undefined;
  return (
    settings.product_types.find(item => node !== undefined && item.browse_nodes.includes(node)) ??
    settings.product_types.find(item => item.browse_nodes.length === 0)
  );
};

/** The channel field behind an Amazon attribute, by which its problems are shown. */
export const channelFieldOf =
  (settings: AmazonSettings, mapping: AmazonProductTypeMapping | undefined) =>
  (attribute: string) => {
    if (attribute === OFFER_ATTRIBUTES.price) return settings.price_field ?? attribute;
    if (attribute === OFFER_ATTRIBUTES.stock) return settings.stock_field ?? attribute;
    const column = mapping?.columns.find(
      item => item.attribute.split('.')[0] === attribute && item.source.type === 'field'
    );
    return column?.source.type === 'field' ? column.source.field : attribute;
  };

/** The channel field behind an attribute of a listing of the product type. */
export const amazonFieldOf = ({ amazon }: DeliveryTargetDb, productType: string) =>
  channelFieldOf(
    amazon!,
    amazon!.product_types.find(entry => entry.product_type === productType)
  );
