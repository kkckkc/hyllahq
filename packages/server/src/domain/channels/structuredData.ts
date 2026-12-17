import { plainText } from '@hyllahq/api-types/quality';
import type {
  StructuredData,
  StructuredOffer,
  StructuredProduct
} from '@hyllahq/api-types/structuredData';
import { ORPCError } from '@orpc/server';

const SCHEMA = 'https://schema.org' as const;
const VARIANT_PROPERTIES = ['color', 'size', 'material', 'pattern'] as const;
const AVAILABILITY: Readonly<Record<string, string>> = {
  in_stock: 'InStock',
  out_of_stock: 'OutOfStock',
  preorder: 'PreOrder',
  backorder: 'BackOrder',
  sold_out: 'SoldOut',
  discontinued: 'Discontinued',
  limited_availability: 'LimitedAvailability',
  online_only: 'OnlineOnly',
  in_store_only: 'InStoreOnly',
  pre_sale: 'PreSale'
};
const CONDITION: Readonly<Record<string, string>> = {
  new: 'NewCondition',
  used: 'UsedCondition',
  refurbished: 'RefurbishedCondition',
  damaged: 'DamagedCondition'
};

type ProductSource = {
  entity_id: string;
  values: Record<string, unknown>;
  images: readonly string[];
  /** Channel field names of the axes at this product's level and above. */
  axes: readonly string[];
};

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const sizeText = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value);

const texts = (value: unknown) => {
  const items = (Array.isArray(value) ? value : [value]).flatMap(item => {
    const written = text(item);
    return written === undefined ? [] : [written];
  });
  return items.length === 0 ? undefined : items;
};

const webUrl = (value: unknown) => {
  const written = text(value);
  if (written === undefined) return undefined;
  try {
    return ['http:', 'https:'].includes(new URL(written).protocol) ? written : undefined;
  } catch {
    return undefined;
  }
};

const enumeration = (value: unknown, names: Readonly<Record<string, string>>) => {
  const written = text(value);
  if (written === undefined) return undefined;
  const name = Object.hasOwn(names, written) ? names[written] : undefined;
  if (name !== undefined) return `${SCHEMA}/${name}`;
  return Object.values(names)
    .map(name => `${SCHEMA}/${name}`)
    .find(url => url === written);
};

const gtinOf = (value: unknown) => {
  const written = text(value);
  if (written === undefined || !/^(?:\d{8}|\d{12,14})$/.test(written)) return undefined;
  const sum = [...written]
    .reverse()
    .reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  return sum % 10 === 0 ? written : undefined;
};

const priceOf = (value: unknown): { amount: string; currency: string } | undefined => {
  if (typeof value === 'string') {
    const match = /^(\d+(?:\.\d+)?) ([A-Z]{3})$/.exec(value.trim());
    return match === null ? undefined : { amount: match[1]!, currency: match[2]! };
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('amount' in value) ||
    !('currency' in value)
  ) {
    return undefined;
  }
  const { amount, currency } = value;
  return typeof amount === 'string' &&
    /^\d+(\.\d+)?$/.test(amount) &&
    typeof currency === 'string' &&
    /^[A-Z]{3}$/.test(currency)
    ? { amount, currency }
    : undefined;
};

const offersOf = (values: ProductSource['values'], currencies: readonly string[]) => {
  const prices = Array.isArray(values['price']) ? values['price'] : [values['price']];
  const offers: StructuredOffer[] = [];
  for (const raw of prices) {
    const price = priceOf(raw);
    if (price === undefined) continue;
    if (currencies.length > 0 && !currencies.includes(price.currency)) continue;
    offers.push({
      '@type': 'Offer',
      price: price.amount,
      priceCurrency: price.currency,
      url: webUrl(values['url']),
      availability: enumeration(values['availability'], AVAILABILITY),
      itemCondition: enumeration(values['condition'], CONDITION)
    });
  }
  return offers.length > 0 ? offers : undefined;
};

const commonProperties = ({ values, images, entity_id }: ProductSource) => {
  const name = text(values['name']);
  if (name === undefined) {
    throw new ORPCError('BAD_REQUEST', {
      message: `Missing name in the channel export of product ${entity_id}`
    });
  }
  const description = text(values['description']);
  const brand = text(values['brand']);
  const mappedImages = (texts(values['image']) ?? []).flatMap(item => webUrl(item) ?? []);
  const links = mappedImages.length > 0 ? mappedImages : images;
  const material = texts(values['material']);
  return {
    name,
    description: description === undefined ? undefined : text(plainText(description)),
    brand: brand === undefined ? undefined : { '@type': 'Brand' as const, name: brand },
    url: webUrl(values['url']),
    image: links.length > 0 ? [...new Set(links)] : undefined,
    color: text(values['color']),
    size: sizeText(values['size']),
    material: material?.length === 1 ? material[0] : material,
    pattern: text(values['pattern'])
  };
};

const propertyValue = (value: unknown) => {
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
    return value;
  }
  return Array.isArray(value) ? texts(value) : text(value);
};

const isVariantProperty = (field: string): field is (typeof VARIANT_PROPERTIES)[number] =>
  VARIANT_PROPERTIES.some(property => property === field);

const productOf = (source: ProductSource, currencies: readonly string[]): StructuredProduct => {
  const { values, entity_id, axes } = source;
  const additionalProperty = axes.flatMap(field => {
    if (isVariantProperty(field)) return [];
    const value = propertyValue(values[field]);
    return value === undefined ? [] : [{ '@type': 'PropertyValue' as const, name: field, value }];
  });
  return {
    '@type': 'Product',
    ...commonProperties(source),
    sku: text(values['sku']) ?? entity_id,
    gtin: gtinOf(values['gtin']),
    mpn: text(values['mpn']),
    offers: offersOf(values, currencies),
    additionalProperty: additionalProperty.length > 0 ? additionalProperty : undefined
  };
};

/** The root is a group only when the channel exports products below it. */
export const toStructuredData = (
  root: ProductSource,
  exported: readonly ProductSource[],
  currencies: readonly string[]
): StructuredData => {
  if (exported.length === 1 && exported[0]?.entity_id === root.entity_id) {
    return { '@context': SCHEMA, ...productOf(root, currencies) };
  }
  const products = exported.map(source => productOf(source, currencies));
  const variesBy = [
    ...new Set(
      exported.flatMap(({ axes }, index) => {
        const product = products[index]!;
        return axes.flatMap(field => {
          if (isVariantProperty(field))
            return product[field] === undefined ? [] : [`${SCHEMA}/${field}`];
          return product.additionalProperty?.some(property => property.name === field)
            ? [field]
            : [];
        });
      })
    )
  ];
  return {
    '@context': SCHEMA,
    '@type': 'ProductGroup',
    ...commonProperties(root),
    productGroupID: root.entity_id,
    variesBy: variesBy.length > 0 ? variesBy : undefined,
    hasVariant: products
  };
};
