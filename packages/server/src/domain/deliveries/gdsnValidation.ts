import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import {
  GDSN_FLAG_ATTRIBUTES,
  GDSN_MEASUREMENT_ATTRIBUTES,
  GDSN_UNIT_DESCRIPTORS
} from '@hyllahq/api-types/gdsn';
import { uneceOfMeasurement } from '@hyllahq/api-types/etimUnits';
import { isValidGtin } from '@hyllahq/api-types/validation';
import type { GdsnItem } from './gdsnItem';
import { isEmpty, isObject } from './feedValues';

type Problem = Pick<DeliveryRejection, 'field' | 'reason'>;

const REQUIRED_TEXTS = ['functional_name', 'description_short'];
const TEXT_LIMITS: Record<string, number> = {
  functional_name: 35,
  description_short: 35,
  description: 200
};

export const measurementOf = (value: unknown) => {
  if (!isObject(value) || typeof value['amount'] !== 'number' || value['amount'] < 0) return null;
  const unit = typeof value['unit'] === 'string' ? uneceOfMeasurement(value['unit']) : null;
  return unit === null ? null : { amount: value['amount'], unit };
};

export const flagOf = (value: unknown) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : null;

/** What the item itself breaks of what a data pool takes. */
const problemsOf = (item: GdsnItem) => {
  const problems: Problem[] = [];
  const reject = (field: string, reason: Problem['reason']) => problems.push({ field, reason });
  const { fields, texts } = item;

  if (item.gtin === '') reject('gtin', { code: 'required' });
  else if (!isValidGtin(item.gtin)) reject('gtin', { code: 'format' });

  if (item.brick === null) reject('gpc_brick', { code: 'required' });
  else if (!/^\d{8}$/.test(item.brick)) reject('gpc_brick', { code: 'format' });

  const brand = fields['brand_name'];
  if (isEmpty(brand)) reject('brand_name', { code: 'required' });
  else if ([...String(brand)].length > 70) reject('brand_name', { code: 'max_length', limit: 70 });

  const descriptor = fields['trade_item_unit_descriptor'];
  if (isEmpty(descriptor)) reject('trade_item_unit_descriptor', { code: 'required' });
  else if (!(GDSN_UNIT_DESCRIPTORS as readonly unknown[]).includes(descriptor)) {
    reject('trade_item_unit_descriptor', { code: 'allowed_values' });
  }

  for (const name of REQUIRED_TEXTS) {
    if (texts[name] === undefined) reject(name, { code: 'required' });
  }
  for (const [name, limit] of Object.entries(TEXT_LIMITS)) {
    if (texts[name]?.some(({ text }) => [...text].length > limit)) {
      reject(name, { code: 'max_length', limit });
    }
  }

  for (const name of GDSN_MEASUREMENT_ATTRIBUTES) {
    if (!isEmpty(fields[name]) && measurementOf(fields[name]) === null) {
      reject(name, { code: 'format' });
    }
  }
  for (const name of GDSN_FLAG_ATTRIBUTES) {
    if (!isEmpty(fields[name]) && flagOf(fields[name]) === null) reject(name, { code: 'format' });
  }
  const country = fields['country_of_origin'];
  if (!isEmpty(country) && !/^\d{3}$/.test(String(country))) {
    reject('country_of_origin', { code: 'format' });
  }
  const date = fields['effective_date'];
  if (!isEmpty(date) && !/^\d{4}-\d{2}-\d{2}/.test(String(date))) {
    reject('effective_date', { code: 'format' });
  }
  return problems;
};

/**
 * The items a data pool would refuse, and why. A package is refused with what it holds: when a
 * child is missing or refused, has no count, or is the package itself further down.
 */
export const validateGdsnItems = (
  items: readonly GdsnItem[],
  refusedAlready: ReadonlySet<string> = new Set()
) => {
  const rejections: DeliveryRejection[] = [];
  const refused = new Set(refusedAlready);
  const refuse = (entityId: string, problem: Problem) => {
    refused.add(entityId);
    rejections.push({ entity_id: entityId, ...problem });
  };
  const gtins = new Set<string>();
  for (const item of items) {
    for (const problem of problemsOf(item)) refuse(item.entity_id, problem);
    if (item.gtin === '') continue;
    if (gtins.has(item.gtin)) {
      refuse(item.entity_id, { field: 'gtin', reason: { code: 'duplicate' } });
    }
    gtins.add(item.gtin);
  }

  // An item is sound once everything it holds is, so what is left over holds itself
  const byId = new Map(items.map(item => [item.entity_id, item]));
  const sound = new Set<string>();
  for (let added = true; added; ) {
    added = false;
    for (const item of byId.values()) {
      if (sound.has(item.entity_id) || refused.has(item.entity_id)) continue;
      const complete = item.children.every(
        child =>
          sound.has(child.entity_id) && Number.isInteger(child.quantity) && child.quantity > 0
      );
      if (complete) {
        sound.add(item.entity_id);
        added = true;
      }
    }
  }
  for (const item of items) {
    if (!sound.has(item.entity_id) && !refused.has(item.entity_id)) {
      refuse(item.entity_id, { field: 'children', reason: { code: 'child' } });
    }
  }
  return {
    accepted: items.filter(item => sound.has(item.entity_id)),
    rejections,
    refused
  };
};
