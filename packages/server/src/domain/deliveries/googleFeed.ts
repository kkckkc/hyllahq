import type {
  DeliveryRejection,
  DeliveryTemplateColumn
} from '@hyllahq/api-types/deliveriesContract';
import { requiredNames, sometimesRequired } from '@hyllahq/api-types/formatAttributes';
import { GOOGLE_FEED_ATTRIBUTES } from '@hyllahq/api-types/googleFeed';
import type { ExportedEntity } from '../variants/flattenExport';
import { applyTemplate } from './deliveryTemplate';
import { absoluteImages, amountText, isEmpty, isObject, isWebAddress, PRICE } from './feedValues';

/** A product of the feed, by Google's attribute names. */
export type FeedItem = Record<string, unknown>;

const MAX_ADDITIONAL_IMAGES = 10;
const REQUIRED = requiredNames('google_xml');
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
const RELATIONSHIPS = [
  'part_of_set',
  'required_part',
  'often_bought_with',
  'substitute',
  'different_brand',
  'accessory'
];

/** The attributes that repeat, with what each entry and all of them together may hold. */
const REPEATED: Record<
  string,
  { items: number; total?: number; parts?: Record<string, number | readonly string[]> }
> = {
  variant_option: { items: 30, total: 5000, parts: { name: 250, value: 250 } },
  question_and_answer: { items: 30, total: 10_000, parts: { question: 1000, answer: 1000 } },
  related_product: {
    items: 30,
    parts: { relationship_type: RELATIONSHIPS, identifier_type: ['gtin', 'id'] }
  },
  document_link: { items: 5 }
};
const CONSUMER_NOTICES = ['legal_disclaimer', 'safety_warning', 'prop_65'];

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

/** Checkout eligibility is written as Google's guide writes it, and alone needs no name. */
const nativeCommerce = (value: unknown) => {
  const flag = (part: unknown) => {
    if (part === true || part === 'yes') return 'TRUE';
    return part === false || part === 'no' ? 'FALSE' : part;
  };
  if (!isObject(value)) return { checkout_eligibility: flag(value) };
  return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, flag(part)]));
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
  if (!isEmpty(item['native_commerce'])) {
    item['native_commerce'] = nativeCommerce(item['native_commerce']);
  }
  const [main, ...others] = entity.images ?? [];
  set('variant_option', entity.options);
  set('id', entity.entity_id);
  set('item_group_id', entity.group_id);
  if (entity.category?.source === 'google') {
    set('google_product_category', entity.category.external_id);
  }
  set('image_link', main);
  set('additional_image_link', others.slice(0, MAX_ADDITIONAL_IMAGES));
  return item;
};

/** What the attributes read by shopping agents break of their limits. */
const agentProblemsOf = (item: FeedItem) => {
  const problems: Pick<DeliveryRejection, 'field' | 'reason'>[] = [];
  const reject = (field: string, reason: DeliveryRejection['reason']) =>
    problems.push({ field, reason });
  const entriesOf = (name: string) => {
    const value = item[name];
    if (isEmpty(value)) return [];
    return Array.isArray(value) ? value : [value];
  };
  const checkText = (field: string, value: unknown, limit: number) => {
    if (typeof value !== 'string') reject(field, { code: 'format' });
    else if ([...value].length > limit) reject(field, { code: 'max_length', limit });
  };

  for (const [field, { items, total, parts }] of Object.entries(REPEATED)) {
    const entries = entriesOf(field);
    if (entries.length > items) reject(field, { code: 'max_items', limit: items });
    let length = 0;
    for (const entry of entries) {
      if (parts === undefined) {
        checkText(field, entry, 2000);
        if (typeof entry === 'string' && !isWebAddress(entry)) reject(field, { code: 'format' });
        continue;
      }
      if (!isObject(entry)) {
        reject(field, { code: 'format' });
        continue;
      }
      length += Object.values(entry).reduce<number>(
        (sum, part) => sum + [...String(part)].length,
        0
      );
      for (const [name, rule] of Object.entries(parts)) {
        const part = entry[name];
        const path = `${field}.${name}`;
        if (isEmpty(part)) reject(path, { code: 'required' });
        else if (typeof rule === 'number') checkText(path, part, rule);
        else if (!rule.includes(part as string)) reject(path, { code: 'allowed_values' });
      }
      if (field === 'related_product' && isEmpty(entry['identifier'])) {
        reject('related_product.identifier', { code: 'required' });
      }
    }
    if (total !== undefined && length > total) {
      reject(field, { code: 'max_length', limit: total });
    }
  }
  for (const notice of entriesOf('consumer_notice')) {
    if (!isObject(notice)) {
      reject('consumer_notice', { code: 'format' });
      continue;
    }
    const { notice_type: type, notice_message: message } = notice;
    if (!CONSUMER_NOTICES.includes(type as string)) {
      reject('consumer_notice.notice_type', { code: 'allowed_values' });
    }
    if (isEmpty(message)) reject('consumer_notice.notice_message', { code: 'required' });
    else checkText('consumer_notice.notice_message', message, 1000);
  }
  const { popularity_rank: rank, item_group_title: groupTitle } = item;
  if (!isEmpty(rank) && !(Number(rank) >= 0 && Number(rank) <= 100)) {
    reject('popularity_rank', { code: 'format' });
  }
  if (!isEmpty(groupTitle)) checkText('item_group_title', groupTitle, 150);
  const commerce = item['native_commerce'];
  if (isObject(commerce)) {
    for (const [name, flag] of Object.entries(commerce)) {
      if (flag !== 'TRUE' && flag !== 'FALSE') {
        reject(`native_commerce.${name}`, { code: 'allowed_values' });
      }
    }
  }
  return problems;
};

const problemsOf = (item: FeedItem, images: readonly string[]) => {
  const problems: Pick<DeliveryRejection, 'field' | 'reason'>[] = [];
  const reject = (field: string, reason: DeliveryRejection['reason']) =>
    problems.push({ field, reason });
  for (const field of REQUIRED) {
    if (isEmpty(item[field])) reject(field, { code: 'required' });
  }
  if (['preorder', 'backorder'].includes(item['availability'] as string)) {
    for (const { name } of sometimesRequired('google_xml')) {
      if (isEmpty(item[name])) reject(name, { code: 'required' });
    }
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
    if (PRICES.includes(field) && !PRICE.test(value)) {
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
  return [...problems, ...agentProblemsOf(item)];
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

export const escapeXml = (text: string) =>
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
    const item = feedItem(entity, template);
    absoluteImages(item, ['image_link', 'additional_image_link'], entity.images, publicAppUrl);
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
