import { z } from 'zod';

const text = z.string().min(1);
const webUrl = z.url({ protocol: /^https?$/ });
const brandSchema = z.object({ '@type': z.literal('Brand'), name: text });
const offerSchema = z.object({
  '@type': z.literal('Offer'),
  price: z.string().regex(/^\d+(\.\d+)?$/),
  priceCurrency: z.string().regex(/^[A-Z]{3}$/),
  url: webUrl.optional(),
  availability: webUrl.optional(),
  itemCondition: webUrl.optional()
});
const propertySchema = z.object({
  '@type': z.literal('PropertyValue'),
  name: text,
  value: z.union([text, z.number(), z.boolean(), z.array(text).min(1)])
});

const common = {
  name: text,
  description: text.optional(),
  brand: brandSchema.optional(),
  url: webUrl.optional(),
  image: z.array(webUrl).min(1).optional(),
  color: text.optional(),
  size: text.optional(),
  material: z.union([text, z.array(text).min(1)]).optional(),
  pattern: text.optional()
};

const productSchema = z.object({
  '@type': z.literal('Product'),
  ...common,
  sku: text,
  gtin: text.optional(),
  mpn: text.optional(),
  offers: z.array(offerSchema).min(1).optional(),
  additionalProperty: z.array(propertySchema).min(1).optional()
});

const context = z.literal('https://schema.org');
const productGroupSchema = z.object({
  '@context': context,
  '@type': z.literal('ProductGroup'),
  ...common,
  productGroupID: text,
  variesBy: z.array(text).min(1).optional(),
  hasVariant: z.array(productSchema).min(1)
});

export const structuredDataSchema = z.discriminatedUnion('@type', [
  productSchema.extend({ '@context': context }),
  productGroupSchema
]);

export type StructuredData = z.infer<typeof structuredDataSchema>;
export type StructuredProduct = z.infer<typeof productSchema>;
export type StructuredOffer = z.infer<typeof offerSchema>;
