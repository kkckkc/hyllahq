import { BMECAT_FEED_ATTRIBUTES } from './bmecatFeed';
import type { DeliveryFormat } from './deliveriesContract';
import { GDSN_ATTRIBUTES } from './gdsn';
import { GOOGLE_FEED_ATTRIBUTES } from './googleFeed';
import { OPENAI_FEED_ATTRIBUTES } from './openaiFeed';

/** The formats that only take attributes with names of their own. */
export const SET_FORMATS = [
  'google_xml',
  'google_merchant',
  'openai_jsonl',
  'bmecat_xml',
  'gdsn_xml'
] as const satisfies readonly DeliveryFormat[];
export type SetFormat = (typeof SET_FORMATS)[number];

export const hasSetAttributes = (format: DeliveryFormat): format is SetFormat =>
  (SET_FORMATS as readonly DeliveryFormat[]).includes(format);

const NAMES: Record<SetFormat, readonly string[]> = {
  google_xml: GOOGLE_FEED_ATTRIBUTES,
  google_merchant: GOOGLE_FEED_ATTRIBUTES,
  openai_jsonl: OPENAI_FEED_ATTRIBUTES,
  bmecat_xml: BMECAT_FEED_ATTRIBUTES,
  gdsn_xml: GDSN_ATTRIBUTES
};

/** The names that a format has for its attributes; null for one that takes any. */
export const attributeNamesOf = (format: DeliveryFormat): readonly string[] | null =>
  hasSetAttributes(format) ? NAMES[format] : null;

/** When an attribute is required of some products only. */
export type RequiredWhen = 'preorder' | 'checkout' | 'weight' | 'dimensions' | 'etim_features';

export type Requirement =
  | { type: 'always'; name: string }
  /** One of the options is enough, with all of its attributes. The first is what is checked. */
  | { type: 'one_of'; options: readonly [readonly string[], ...(readonly string[])[]] }
  | { type: 'sometimes'; name: string; when: RequiredWhen };

const always = (...names: string[]) => names.map(name => ({ type: 'always' as const, name }));
const sometimes = (when: RequiredWhen, ...names: string[]) =>
  names.map(name => ({ type: 'sometimes' as const, name, when }));

const GOOGLE: readonly Requirement[] = [
  ...always('id', 'title', 'description', 'link', 'image_link', 'availability', 'price'),
  ...sometimes('preorder', 'availability_date')
];

/** What each format refuses a product without, in the order it is checked and shown. */
export const REQUIREMENTS: Record<SetFormat, readonly Requirement[]> = {
  google_xml: GOOGLE,
  google_merchant: GOOGLE,
  openai_jsonl: [
    ...always(
      'item_id',
      'title',
      'description',
      'url',
      'brand',
      'seller_name',
      'image_url',
      'availability',
      'price',
      'target_countries',
      'store_country'
    ),
    ...sometimes('checkout', 'seller_privacy_policy', 'seller_tos'),
    ...sometimes('weight', 'item_weight_unit'),
    ...sometimes('dimensions', 'dimensions_unit')
  ],
  bmecat_xml: [
    ...always('supplier_aid', 'description_short', 'order_unit'),
    { type: 'one_of', options: [['price_amount', 'price_currency'], ['price']] },
    ...sometimes('etim_features', 'etim_class')
  ],
  gdsn_xml: always(
    'gtin',
    'gpc_brick',
    'brand_name',
    'trade_item_unit_descriptor',
    'functional_name',
    'description_short'
  )
};

/** The attributes that every product needs, by the names they are checked under. */
export const requiredNames = (format: SetFormat): string[] =>
  REQUIREMENTS[format].flatMap(need =>
    need.type === 'always' ? [need.name] : need.type === 'one_of' ? need.options[0] : []
  );

/** The attributes that some products need, with when they do. */
export const sometimesRequired = (format: SetFormat) =>
  REQUIREMENTS[format].filter(need => need.type === 'sometimes');

/** What HyllaHQ fills an attribute with by itself. */
export type Fill =
  | 'record_id'
  | 'main_image'
  | 'other_images'
  | 'variant_group'
  | 'has_variants'
  | 'variant_options'
  | 'google_category'
  | 'channel_category'
  | 'etim_class'
  | 'gpc_brick';

const GOOGLE_FILLED: Readonly<Record<string, Fill>> = {
  id: 'record_id',
  image_link: 'main_image',
  additional_image_link: 'other_images',
  item_group_id: 'variant_group',
  variant_option: 'variant_options',
  google_product_category: 'google_category'
};

/** The attributes of each format that are filled in when nothing else is. */
export const FILLED: Record<SetFormat, Readonly<Record<string, Fill>>> = {
  google_xml: GOOGLE_FILLED,
  google_merchant: GOOGLE_FILLED,
  openai_jsonl: {
    item_id: 'record_id',
    image_url: 'main_image',
    additional_image_urls: 'other_images',
    group_id: 'variant_group',
    listing_has_variations: 'has_variants',
    variant_dict: 'variant_options',
    product_category: 'channel_category'
  },
  bmecat_xml: { etim_class: 'etim_class' },
  gdsn_xml: { gpc_brick: 'gpc_brick' }
};
