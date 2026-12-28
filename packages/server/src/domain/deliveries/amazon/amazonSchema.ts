import type { AmazonProductType } from '@hyllahq/api-types/amazon';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import { Ajv2019, type ErrorObject, type ValidateFunction } from 'ajv/dist/2019.js';
import type { DatabaseAdapter } from '../../../db/database';
import type { DeliveryTargetDb } from '../db/deliveriesDatabase';
import { DeliveryError } from '../deliveryErrors';
import type { SpApiClient } from './spApiClient';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** A node of a product type schema, as far as it is read here. */
export type SchemaNode = {
  type?: string;
  title?: string;
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  required?: string[];
  enum?: unknown[];
  anyOf?: SchemaNode[];
  $ref?: string;
};

/** Attributes the connector fills in itself. */
const OWN_ATTRIBUTES =
  /^(parentage_level|child_parent_sku_relationship|variation_theme|purchasable_offer|fulfillment_availability|recommended_browse_nodes|main_product_image_locator|other_product_image_locator_\d)$/;

/** Say where a value applies, not what it is. */
export const SELECTORS = ['marketplace_id', 'language_tag'];

const scopeOf = ({ amazon }: DeliveryTargetDb) => `${amazon!.marketplace_id}:${amazon!.seller_id}`;

/** The product type schema as it was last fetched, however old; null when it never was. */
export const cachedProductType = async (
  db: DatabaseAdapter,
  target: DeliveryTargetDb,
  productType: string
) => {
  const cached = await db.deliveries.getAmazonProductType(target.id, productType);
  return cached?.scope === scopeOf(target) ? (cached.schema as SchemaNode) : null;
};

/** The product type schema of a target, fetched again once it is a day old. */
export const loadProductType = async (
  db: DatabaseAdapter,
  client: SpApiClient,
  target: DeliveryTargetDb,
  productType: string
) => {
  const scope = scopeOf(target);
  const cached = await db.deliveries.getAmazonProductType(target.id, productType);
  if (cached?.scope === scope && Date.now() - cached.fetched_at.getTime() < MAX_AGE_MS) {
    return cached.schema as SchemaNode;
  }
  const schema = await client.getProductTypeSchema(productType);
  await db.deliveries.saveAmazonProductType({
    target_id: target.id,
    product_type: productType,
    scope,
    schema,
    fetched_at: new Date()
  });
  return schema as SchemaNode;
};

const enumOf = (node: SchemaNode | undefined): string[] | null => {
  const values = node?.enum ?? node?.anyOf?.find(option => option.enum)?.enum;
  return values ? values.map(String) : null;
};

export const describeProductType = (productType: string, schema: SchemaNode): AmazonProductType => {
  const required = new Set(schema.required ?? []);
  const attributes = Object.entries(schema.properties ?? {})
    .filter(([name]) => !OWN_ATTRIBUTES.test(name))
    .map(([name, node]) => {
      const properties = node.items?.properties ?? {};
      const keys = Object.keys(properties).filter(key => !SELECTORS.includes(key));
      return {
        name,
        title: node.title ?? name,
        required: required.has(name),
        paths:
          keys.length === 0 || keys.includes('value') ? [name] : keys.map(key => `${name}.${key}`),
        allowed_values: enumOf(properties['value'])
      };
    })
    .toSorted((a, b) => Number(b.required) - Number(a.required) || a.name.localeCompare(b.name));
  return {
    product_type: productType,
    attributes,
    variation_themes:
      enumOf(schema.properties?.['variation_theme']?.items?.properties?.['name']) ?? []
  };
};

const compiled = new WeakMap<object, ValidateFunction>();

const compile = (schema: SchemaNode) => {
  let validate = compiled.get(schema);
  if (validate === undefined) {
    // Amazon's meta-schema adds keywords of its own, which are left unchecked
    const ajv = new Ajv2019({
      strict: false,
      allErrors: true,
      validateFormats: false,
      validateSchema: false
    });
    const { $schema: _meta, ...rest } = schema as SchemaNode & { $schema?: string };
    try {
      validate = ajv.compile(rest);
    } catch {
      throw new DeliveryError('A product type schema from Amazon cannot be read', true);
    }
    compiled.set(schema, validate);
  }
  return validate;
};

const TYPES = ['string', 'number', 'boolean', 'array', 'object'] as const;

const reasonOf = (error: ErrorObject): DeliveryRejection['reason'] => {
  const params = error.params as { type?: string; limit?: number };
  switch (error.keyword) {
    case 'required':
      return { code: 'required' };
    case 'type': {
      const expected = TYPES.find(type => type === params.type);
      return { code: 'type', expected: expected ?? 'number' };
    }
    case 'maxLength':
      return { code: 'max_length', limit: params.limit! };
    case 'maxItems':
      return { code: 'max_items', limit: params.limit! };
    case 'enum':
    case 'const':
      return { code: 'allowed_values' };
    default:
      return { code: 'format' };
  }
};

/** Keywords that only say that another error happened. */
const WRAPPERS = new Set(['if', 'anyOf', 'oneOf', 'allOf']);

/** What is wrong with the attributes of a listing, one finding for each attribute and reason. */
export const validateAttributes = (
  schema: SchemaNode,
  entityId: string,
  attributes: Record<string, unknown>,
  fieldOf: (attribute: string) => string
): DeliveryRejection[] => {
  const validate = compile(schema);
  if (validate(attributes)) return [];
  const found = new Map<string, DeliveryRejection>();
  for (const error of validate.errors ?? []) {
    if (WRAPPERS.has(error.keyword)) continue;
    const attribute =
      error.instancePath.split('/')[1] ??
      (error.params as { missingProperty?: string }).missingProperty ??
      'attributes';
    const rejection = { entity_id: entityId, field: fieldOf(attribute), reason: reasonOf(error) };
    found.set(`${rejection.field}:${rejection.reason.code}`, rejection);
  }
  return [...found.values()];
};
