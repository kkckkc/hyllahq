import type { MerchantSettings } from '@hyllahq/api-types/googleMerchant';
import type { DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import type { ExportedEntity } from '../../variants/flattenExport';
import { feedItem } from '../googleFeed';
import { absoluteImages, isEmpty } from '../feedValues';
import type { MerchantProductInput } from './merchantApiClient';

/** The attributes the Merchant API takes as text, by the name they have in a Google feed. */
const TEXT: Record<string, string> = {
  title: 'title',
  description: 'description',
  link: 'link',
  mobile_link: 'mobileLink',
  image_link: 'imageLink',
  brand: 'brand',
  mpn: 'mpn',
  color: 'color',
  material: 'material',
  pattern: 'pattern',
  item_group_id: 'itemGroupId',
  item_group_title: 'itemGroupTitle',
  google_product_category: 'googleProductCategory',
  short_title: 'shortTitle',
  size_system: 'sizeSystem',
  custom_label_0: 'customLabel0',
  custom_label_1: 'customLabel1',
  custom_label_2: 'customLabel2',
  custom_label_3: 'customLabel3',
  custom_label_4: 'customLabel4'
};

/** The attributes that repeat. */
const LISTS: Record<string, string> = {
  additional_image_link: 'additionalImageLinks',
  lifestyle_image_link: 'lifestyleImageLinks',
  gtin: 'gtins',
  product_type: 'productTypes',
  product_highlight: 'productHighlights',
  size: 'sizes',
  size_type: 'sizeTypes'
};

/** The attributes whose values are one of a set, which the API writes in capitals. */
const ENUMS: Record<string, string> = {
  availability: 'availability',
  condition: 'condition',
  age_group: 'ageGroup',
  gender: 'gender'
};

const FLAGS: Record<string, string> = {
  identifier_exists: 'identifierExists',
  is_bundle: 'isBundle',
  adult: 'adult'
};

const PRICES: Record<string, string> = {
  price: 'price',
  sale_price: 'salePrice',
  cost_of_goods_sold: 'costOfGoodsSold'
};

const DATES: Record<string, string> = {
  availability_date: 'availabilityDate',
  expiration_date: 'expirationDate'
};

const FEED_NAMES = new Map(
  [TEXT, LISTS, ENUMS, FLAGS, PRICES, DATES].flatMap(names =>
    Object.entries(names).map(([feed, api]) => [api, feed] as const)
  )
);

/** The feed's name of an attribute, however Google writes it: `imageLink` or `image link`. */
export const feedNameOf = (attribute: string) => {
  const name = attribute.trim().split('.').at(-1)!.replace(/^n:/, '');
  return (
    FEED_NAMES.get(name) ??
    name
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[\s-]+/g, '_')
      .toLowerCase()
  );
};

/** A price as a feed writes it, `199.00 SEK`, as the API does: micros of the currency. */
export const priceOf = (text: string) => {
  const match = /^(\d+)(?:\.(\d+))?\s+([A-Z]{3})$/.exec(text.trim());
  if (match === null) return undefined;
  const [, whole, decimals = '', currency] = match;
  const micros = `${whole}${decimals.slice(0, 6).padEnd(6, '0')}`.replace(/^0+(?=\d)/, '');
  return { amountMicros: micros, currencyCode: currency };
};

const textOf = (value: unknown) => (typeof value === 'string' ? value : String(value));

const flagOf = (value: unknown) => {
  if (value === true || value === 'yes' || value === 'true') return true;
  if (value === false || value === 'no' || value === 'false') return false;
  return undefined;
};

/**
 * The product of a record as the Merchant API takes it. Attributes of the feed it has no name for,
 * such as shipping and tax, are left out.
 */
export const merchantProduct = (
  entity: ExportedEntity,
  template: readonly DeliveryTemplateColumn[] | null,
  settings: Pick<MerchantSettings, 'content_language' | 'feed_label'>,
  publicAppUrl: string
): MerchantProductInput => {
  const item = feedItem(entity, template);
  absoluteImages(item, ['image_link', 'additional_image_link'], entity.images, publicAppUrl);
  const attributes: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(item)) {
    if (isEmpty(value) || name === 'id') continue;
    const list = Array.isArray(value) ? value : [value];
    const text = TEXT[name];
    const repeated = LISTS[name];
    const enumerated = ENUMS[name];
    const flag = FLAGS[name];
    const price = PRICES[name];
    const date = DATES[name];
    if (text !== undefined) attributes[text] = textOf(list[0]);
    else if (repeated !== undefined) attributes[repeated] = list.map(textOf);
    else if (enumerated !== undefined) attributes[enumerated] = textOf(list[0]).toUpperCase();
    else if (flag !== undefined) {
      const parsed = flagOf(list[0]);
      if (parsed !== undefined) attributes[flag] = parsed;
    } else if (price !== undefined) {
      const parsed = priceOf(textOf(list[0]));
      if (parsed !== undefined) attributes[price] = parsed;
    } else if (date !== undefined) {
      const parsed = new Date(textOf(list[0]));
      if (!Number.isNaN(parsed.getTime())) attributes[date] = parsed.toISOString();
    } else if (name === 'multipack') {
      const count = Number(list[0]);
      if (Number.isInteger(count)) attributes['multipack'] = String(count);
    }
  }
  return {
    offerId: textOf(item['id']),
    contentLanguage: settings.content_language,
    feedLabel: settings.feed_label,
    productAttributes: attributes
  };
};
