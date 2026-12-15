import type {
  DeliveryRejection,
  DeliveryValidationRule
} from '@hyllahq/api-types/deliveriesContract';
import type { ExportedEntity } from '../variants/flattenExport';

const isEmpty = (value: unknown) =>
  value == null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

const valueType = (value: unknown) => (Array.isArray(value) ? 'array' : typeof value);

export const validateDelivery = (
  entities: ExportedEntity[],
  rules: readonly DeliveryValidationRule[]
) => {
  if (rules.length === 0) return { accepted: entities, rejections: [], rejectedRecords: 0 };

  const accepted: ExportedEntity[] = [];
  const rejections: DeliveryRejection[] = [];
  for (const entity of entities) {
    const before = rejections.length;
    for (const rule of rules) {
      const { field } = rule;
      const value = Object.hasOwn(entity.values, field) ? entity.values[field] : undefined;
      const reject = (reason: DeliveryRejection['reason']) =>
        rejections.push({ entity_id: entity.entity_id, field, reason });
      if (isEmpty(value)) {
        if (rule.required) reject({ code: 'required' });
        continue;
      }
      if (rule.type !== undefined && valueType(value) !== rule.type) {
        reject({ code: 'type', expected: rule.type });
        continue;
      }
      if (typeof value === 'string') {
        if (rule.max_length !== undefined && [...value].length > rule.max_length) {
          reject({ code: 'max_length', limit: rule.max_length });
        }
        if (rule.allowed_values !== undefined && !rule.allowed_values.includes(value)) {
          reject({ code: 'allowed_values' });
        }
      }
    }
    if (rejections.length === before) accepted.push(entity);
  }
  return { accepted, rejections, rejectedRecords: entities.length - accepted.length };
};
