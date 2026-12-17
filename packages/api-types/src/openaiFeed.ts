/**
 * The fields of OpenAI's commerce product feed schema. A value under any other name is left out of
 * the feed.
 */
export const OPENAI_FEED_ATTRIBUTES: readonly string[] = [
  'item_id',
  'offer_id',
  'group_id',
  'listing_has_variations',
  'variant_dict',
  'title',
  'description',
  'url',
  'brand',
  'seller_name',
  'marketplace_seller',
  'image_url',
  'additional_image_urls',
  'availability',
  'price',
  'sale_price',
  'target_countries',
  'store_country',
  'is_eligible_search',
  'is_eligible_checkout',
  'is_ads_eligible',
  'seller_url',
  'seller_privacy_policy',
  'seller_tos',
  'gtin',
  'mpn',
  'condition',
  'product_category',
  'material',
  'color',
  'size',
  'gender',
  'age_group',
  'dimensions',
  'length',
  'width',
  'height',
  'dimensions_unit',
  'weight',
  'item_weight_unit',
  'shipping_price',
  'shipping',
  'accepts_returns',
  'return_deadline_in_days',
  'return_policy',
  'review_count',
  'star_rating',
  'size_system',
  'store_review_count',
  'store_star_rating',
  'accepts_exchanges',
  'is_digital',
  'ads_metadata'
];

/** The fields that hold named values, so that a layout can fill them one by one. */
const OBJECTS = ['variant_dict', 'dimensions', 'ads_metadata'];

/** Whether a column of a layout can be written to the feed; dots make the named values of objects. */
export const isOpenAiFeedName = (name: string) => {
  const [head, ...rest] = name.split('.');
  if (rest.length === 0) return OPENAI_FEED_ATTRIBUTES.includes(head!);
  return OBJECTS.includes(head!) && rest.length === 1;
};
