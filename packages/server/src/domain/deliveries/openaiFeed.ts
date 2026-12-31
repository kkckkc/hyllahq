import type {
  DeliveryRejection,
  DeliveryTemplateColumn
} from '@hyllahq/api-types/deliveriesContract';
import {
  requiredNames,
  type RequiredWhen,
  sometimesRequired
} from '@hyllahq/api-types/formatAttributes';
import { OPENAI_FEED_ATTRIBUTES } from '@hyllahq/api-types/openaiFeed';
import type { ExportedEntity } from '../variants/flattenExport';
import { applyTemplate } from './deliveryTemplate';
import type { FeedItem } from './googleFeed';
import { absoluteImages, amountText, isEmpty, isObject, isWebAddress, PRICE } from './feedValues';

const REQUIRED = requiredNames('openai_jsonl');
const ALLOWED: Record<string, readonly string[]> = {
  availability: ['in_stock', 'out_of_stock', 'pre_order', 'backorder', 'unknown'],
  condition: ['new', 'refurbished', 'used'],
  gender: ['male', 'female', 'unisex'],
  age_group: ['newborn', 'infant', 'toddler', 'kids', 'adult'],
  dimensions_unit: ['in', 'cm', 'ft', 'm', 'mm'],
  item_weight_unit: ['g', 'kg', 'oz', 'lb']
};
const BOOLEANS = [
  'listing_has_variations',
  'is_eligible_search',
  'is_eligible_checkout',
  'is_ads_eligible',
  'accepts_returns',
  'accepts_exchanges',
  'is_digital'
];
const INTEGERS = ['review_count', 'store_review_count', 'return_deadline_in_days'];
const PRICES = ['price', 'sale_price', 'shipping_price'];
const LINKS = [
  'url',
  'image_url',
  'seller_url',
  'seller_privacy_policy',
  'seller_tos',
  'return_policy'
];
const OBJECTS = ['variant_dict', 'dimensions', 'ads_metadata'];
const LISTS = ['additional_image_urls', 'target_countries'];
const DIMENSIONS = ['length', 'width', 'height'];

/** A value as text: a price as amount and currency, a measurement as amount and unit. */
const textOf = (value: unknown): string => {
  if (!isObject(value)) return String(value);
  if ('amount' in value && 'currency' in value) {
    return `${amountText(value['amount'])} ${String(value['currency'])}`;
  }
  if ('amount' in value && 'unit' in value) return `${value['amount']} ${value['unit']}`;
  return JSON.stringify(value);
};

/** A value in the JSON type of its field. What cannot be is left as it is, to be refused. */
const feedValue = (name: string, value: unknown): unknown => {
  if (LISTS.includes(name)) {
    const list = Array.isArray(value) ? value : String(value).split(',');
    return list.map(part => textOf(part).trim()).filter(part => part !== '');
  }
  // A list of one, such as the price in the channel's only currency, is that one
  const single = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (OBJECTS.includes(name)) {
    return isObject(single)
      ? Object.fromEntries(Object.entries(single).map(([key, part]) => [key, textOf(part)]))
      : single;
  }
  if (BOOLEANS.includes(name)) {
    if (single === 'true') return true;
    return single === 'false' ? false : single;
  }
  if (INTEGERS.includes(name)) {
    return typeof single === 'string' && /^\d+$/.test(single) ? Number(single) : single;
  }
  if (name === 'availability' && single === 'preorder') return 'pre_order';
  return Array.isArray(single) ? single.map(textOf).join(', ') : textOf(single);
};

/** Splits measurements into the number and the unit the schema takes beside it. */
const splitMeasurements = (source: Record<string, unknown>) => {
  const result = { ...source };
  const split = (name: string, unitField: string) => {
    const value = result[name];
    if (!isObject(value) || !('amount' in value) || !('unit' in value)) return;
    // Another unit than that of an earlier dimension is kept in the text, and refused
    if (result[unitField] !== undefined && result[unitField] !== value['unit']) return;
    result[name] = String(value['amount']);
    result[unitField] = value['unit'];
  };
  split('weight', 'item_weight_unit');
  for (const name of DIMENSIONS) split(name, 'dimensions_unit');
  return result;
};

/**
 * The product a record makes. Its values are those of the layout, or else the exported values whose
 * names are OpenAI's. The ids, the variant fields, the images and the category are filled in when
 * nothing else is. Images are links below the app's URL until the file is written.
 */
export const openAiItem = (
  entity: ExportedEntity,
  template: readonly DeliveryTemplateColumn[] | null
): FeedItem => {
  const source = splitMeasurements(
    template === null ? entity.values : applyTemplate(template, entity, 'json')
  );
  const item: FeedItem = {};
  const set = (name: string, value: unknown) => {
    if (isEmpty(item[name]) && !isEmpty(value)) item[name] = value;
  };
  for (const [name, value] of Object.entries(source)) {
    if (!OPENAI_FEED_ATTRIBUTES.includes(name) || isEmpty(value)) continue;
    item[name] = feedValue(name, value);
  }
  const [main, ...others] = entity.images ?? [];
  set('item_id', entity.entity_id);
  set('group_id', entity.group_id);
  if (entity.group_id !== undefined) {
    set('listing_has_variations', true);
    if (entity.options !== undefined) {
      set(
        'variant_dict',
        Object.fromEntries(entity.options.map(({ name, value }) => [name, value]))
      );
    }
  }
  set('image_url', main);
  set('additional_image_urls', others);
  set('product_category', entity.category?.path.join(' > '));
  return item;
};

/** Whether the digits are a GTIN with the right check digit. */
const isGtin = (value: string) =>
  /^(\d{8}|\d{12,14})$/.test(value) &&
  [...value]
    .reverse()
    .reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0) %
    10 ===
    0;

const problemsOf = (item: FeedItem, images: readonly string[]) => {
  const problems: Pick<DeliveryRejection, 'field' | 'reason'>[] = [];
  const reject = (field: string, reason: DeliveryRejection['reason']) =>
    problems.push({ field, reason });
  const applies: Partial<Record<RequiredWhen, boolean>> = {
    checkout: item['is_eligible_checkout'] === true,
    weight: !isEmpty(item['weight']),
    dimensions: DIMENSIONS.some(name => !isEmpty(item[name]))
  };
  const required = [
    ...REQUIRED,
    ...sometimesRequired('openai_jsonl')
      .filter(({ when }) => applies[when])
      .map(({ name }) => name)
  ];
  for (const field of required) {
    if (isEmpty(item[field])) reject(field, { code: 'required' });
  }
  for (const [field, value] of Object.entries(item)) {
    if (isEmpty(value)) continue;
    if (BOOLEANS.includes(field)) {
      if (typeof value !== 'boolean') reject(field, { code: 'format' });
    } else if (INTEGERS.includes(field)) {
      if (!Number.isInteger(value)) reject(field, { code: 'format' });
    } else if (OBJECTS.includes(field)) {
      if (!isObject(value)) reject(field, { code: 'format' });
    } else if (ALLOWED[field] !== undefined) {
      if (!ALLOWED[field].includes(value as string)) reject(field, { code: 'allowed_values' });
    } else if (PRICES.includes(field)) {
      if (!PRICE.test(value as string)) reject(field, { code: 'format' });
    } else if (LINKS.includes(field)) {
      // The images of the record are made absolute later
      if (!images.includes(value as string) && !isWebAddress(value as string)) {
        reject(field, { code: 'format' });
      }
    } else if (DIMENSIONS.includes(field) || field === 'weight') {
      if (!(Number(value) > 0)) reject(field, { code: 'format' });
    }
  }
  const { price, sale_price: sale, gtin } = item;
  if (PRICE.test(String(price)) && PRICE.test(String(sale))) {
    const [amount, currency] = String(price).split(' ');
    const [saleAmount, saleCurrency] = String(sale).split(' ');
    if (saleCurrency !== currency || Number(saleAmount) >= Number(amount)) {
      reject('sale_price', { code: 'format' });
    }
  }
  if (!isEmpty(gtin) && !isGtin(String(gtin))) reject('gtin', { code: 'format' });
  return problems;
};

/** What OpenAI would refuse of the records. */
export const validateOpenAiFeed = (
  entities: readonly ExportedEntity[],
  template: readonly DeliveryTemplateColumn[] | null
) => {
  const ids = new Set<unknown>();
  return entities.flatMap(entity => {
    const item = openAiItem(entity, template);
    const problems = problemsOf(item, entity.images ?? []);
    if (ids.has(item['item_id']))
      problems.push({ field: 'item_id', reason: { code: 'duplicate' } });
    ids.add(item['item_id']);
    return problems.map(problem => ({ entity_id: entity.entity_id, ...problem }));
  });
};

/** One JSON object per line, with image links made absolute with the app's URL. */
export const toOpenAiJsonl = (
  entities: readonly ExportedEntity[],
  template: readonly DeliveryTemplateColumn[] | null,
  { publicAppUrl }: { publicAppUrl: string }
) =>
  entities
    .map(entity => {
      const item = openAiItem(entity, template);
      absoluteImages(item, ['image_url', 'additional_image_urls'], entity.images, publicAppUrl);
      return `${JSON.stringify(item)}\n`;
    })
    .join('');
