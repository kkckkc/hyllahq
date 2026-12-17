import type {
  DeliveryRejection,
  DeliveryTemplateColumn
} from '@hyllahq/api-types/deliveriesContract';
import { GOOGLE_FEED_ATTRIBUTES } from '@hyllahq/api-types/googleFeed';
import type { ExportedEntity } from '../variants/flattenExport';
import { applyTemplate } from './deliveryTemplate';

/** A product of the feed, by Google's attribute names. */
export type FeedItem = Record<string, unknown>;

const MAX_ADDITIONAL_IMAGES = 10;
const REQUIRED = ['id', 'title', 'description', 'link', 'image_link', 'availability', 'price'];
/** The attributes that take one value only. */
const SINGLE = [...REQUIRED, 'item_group_id', 'condition', 'availability_date', 'sale_price'];
const MAX_LENGTHS: Record<string, number> = {
  id: 50,
  title: 150,
  description: 5000,
  item_group_id: 50
};
const ALLOWED: Record<string, readonly string[]> = {
  availability: ['in_stock', 'out_of_stock', 'preorder', 'backorder'],
  condition: ['new', 'refurbished', 'used']
};
const PRICES = ['price', 'sale_price'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isEmpty = (value: unknown) =>
  value == null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

/** At least two decimals, as Google writes prices, without rounding what has more. */
const amountText = (amount: unknown) => {
  const [whole, decimals = ''] = String(amount).split('.');
  return `${whole}.${decimals.padEnd(2, '0')}`;
};

/** A value as the feed writes it: text, or an object of attributes nested in it. */
const feedValue = (value: unknown): unknown => {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(feedValue);
  if (!isObject(value)) return value;
  if ('amount' in value && 'currency' in value) {
    return `${amountText(value['amount'])} ${String(value['currency'])}`;
  }
  if ('amount' in value && 'unit' in value) return `${value['amount']} ${value['unit']}`;
  return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, feedValue(part)]));
};

/**
 * The product a record makes. Its values are those of the layout, or else the exported values whose
 * names are Google's. The id, the variant group and the images are filled in when nothing else is.
 * Images are links below the app's URL until the file is written.
 */
export const feedItem = (
  entity: ExportedEntity,
  template: readonly DeliveryTemplateColumn[] | null
): FeedItem => {
  const source = template === null ? entity.values : applyTemplate(template, entity, 'json');
  const item: FeedItem = {};
  const set = (name: string, value: unknown) => {
    if (isEmpty(item[name]) && !isEmpty(value)) item[name] = value;
  };
  for (const [name, value] of Object.entries(source)) {
    if (!GOOGLE_FEED_ATTRIBUTES.includes(name) || isEmpty(value)) continue;
    const written = feedValue(value);
    // A list of one, such as the price in the channel's only currency, is that one
    item[name] = Array.isArray(written) && written.length === 1 ? written[0] : written;
  }
  const [main, ...others] = entity.images ?? [];
  set('id', entity.entity_id);
  set('item_group_id', entity.group_id);
  if (entity.category?.source === 'google') {
    set('google_product_category', entity.category.external_id);
  }
  set('image_link', main);
  set('additional_image_link', others.slice(0, MAX_ADDITIONAL_IMAGES));
  return item;
};

const isWebAddress = (value: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

const problemsOf = (item: FeedItem, images: readonly string[]) => {
  const problems: Pick<DeliveryRejection, 'field' | 'reason'>[] = [];
  const reject = (field: string, reason: DeliveryRejection['reason']) =>
    problems.push({ field, reason });
  for (const field of REQUIRED) {
    if (isEmpty(item[field])) reject(field, { code: 'required' });
  }
  if (
    ['preorder', 'backorder'].includes(item['availability'] as string) &&
    isEmpty(item['availability_date'])
  ) {
    reject('availability_date', { code: 'required' });
  }
  for (const field of SINGLE) {
    const value = item[field];
    if (isEmpty(value)) continue;
    if (typeof value !== 'string') {
      reject(field, { code: 'format' });
      continue;
    }
    const limit = MAX_LENGTHS[field];
    if (limit !== undefined && [...value].length > limit) {
      reject(field, { code: 'max_length', limit });
    }
    if (ALLOWED[field] !== undefined && !ALLOWED[field].includes(value)) {
      reject(field, { code: 'allowed_values' });
    }
    if (PRICES.includes(field) && !/^\d+(\.\d+)? [A-Z]{3}$/.test(value)) {
      reject(field, { code: 'format' });
    }
    // The images of the record are made absolute later
    if (
      (field === 'link' || field === 'image_link') &&
      !images.includes(value) &&
      !isWebAddress(value)
    ) {
      reject(field, { code: 'format' });
    }
  }
  return problems;
};

/** What Google would refuse of the records, with those it would take. */
export const validateFeed = (
  entities: readonly ExportedEntity[],
  template: readonly DeliveryTemplateColumn[] | null
) => {
  const ids = new Set<unknown>();
  return entities.flatMap(entity => {
    const item = feedItem(entity, template);
    const problems = problemsOf(item, entity.images ?? []);
    if (ids.has(item['id'])) problems.push({ field: 'id', reason: { code: 'duplicate' } });
    ids.add(item['id']);
    return problems.map(problem => ({ entity_id: entity.entity_id, ...problem }));
  });
};

// Characters XML 1.0 cannot hold, even escaped
const INVALID_XML = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

const escapeXml = (text: string) =>
  text
    .replace(INVALID_XML, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const element = (name: string, value: unknown): string => {
  if (isEmpty(value)) return '';
  if (Array.isArray(value)) return value.map(part => element(name, part)).join('');
  const content = isObject(value)
    ? Object.entries(value)
        .filter(([part]) => /^[a-z_][a-z0-9_]*$/.test(part))
        .map(([part, inner]) => element(part, inner))
        .join('')
    : escapeXml(String(value));
  return content === '' ? '' : `<g:${name}>${content}</g:${name}>`;
};

/** The RSS 2.0 document of the records, with image links made absolute with the app's URL. */
export const toGoogleXml = (
  entities: readonly ExportedEntity[],
  template: readonly DeliveryTemplateColumn[] | null,
  { title, publicAppUrl }: { title: string; publicAppUrl: string }
) => {
  const items = entities.map(entity => {
    const images = new Set(entity.images);
    const absolute = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(absolute);
      return images.has(value as string) ? `${publicAppUrl}${value as string}` : value;
    };
    const item = feedItem(entity, template);
    for (const field of ['image_link', 'additional_image_link']) {
      if (field in item) item[field] = absolute(item[field]);
    }
    return `<item>${Object.entries(item)
      .map(([name, value]) => element(name, value))
      .join('')}</item>\n`;
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n' +
    `<title>${escapeXml(title)}</title>\n<link>${escapeXml(publicAppUrl)}</link>\n` +
    `<description>${escapeXml(title)}</description>\n` +
    items.join('') +
    '</channel>\n</rss>\n'
  );
};
