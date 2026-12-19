/**
 * The fields of an article that a BMEcat 2005 delivery writes, named after the elements of BMEcat in
 * lower case. A value under another name is left out of the file, except the ETIM features, which are
 * the attributes `etim_ef…` made when an ETIM class was activated.
 */
export const BMECAT_FEED_ATTRIBUTES: readonly string[] = [
  'supplier_aid',
  'supplier_alt_aid',
  'buyer_aid',
  'manufacturer_aid',
  'description_short',
  'description_long',
  'ean',
  'manufacturer_name',
  'manufacturer_type_descr',
  'keyword',
  'order_unit',
  'content_unit',
  'no_cu_per_ou',
  'price_quantity',
  'quantity_min',
  'quantity_interval',
  'price',
  'price_amount',
  'price_currency',
  'etim_class'
];

/** The attribute an ETIM feature fills: `etim_ef000001`, with the unit's code and `_from` or `_to`. */
export const ETIM_ATTRIBUTE_CODE = /^etim_(ef\d{6})(?:_(eu\d{6}))?(?:_(from|to))?$/;

/** Whether a column of a layout can be written to a BMEcat file. */
export const isBmecatFeedName = (name: string) =>
  BMECAT_FEED_ATTRIBUTES.includes(name) || ETIM_ATTRIBUTE_CODE.test(name);
