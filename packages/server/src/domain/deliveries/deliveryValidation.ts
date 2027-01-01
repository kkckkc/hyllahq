import {
  type DeliveryFormat,
  type DeliveryRejection,
  type DeliveryTemplateColumn,
  type DeliveryValidationRule,
  type FeedFormat,
  isFeedFormat
} from '@hyllahq/api-types/deliveriesContract';
import type { ExportedEntity } from '../variants/flattenExport';
import { templatedColumns } from './columnTemplate';
import { columnValue } from './deliveryTemplate';
import { linkValue, withLinkUrls } from './linkValues';
import { validateBmecatFeed } from './bmecatFeed';
import { validateFeed } from './googleFeed';
import { validateOpenAiFeed } from './openaiFeed';

const isEmpty = (value: unknown) =>
  value == null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

const valueType = (value: unknown) => (Array.isArray(value) ? 'array' : typeof value);

/** The value a rule is about. A link that nothing is sent of counts as none; others go by their id. */
const checkedValue = ({ values, links }: ExportedEntity, field: string) => {
  if (!Object.hasOwn(values, field)) return undefined;
  const link = links?.[field];
  return link !== undefined && linkValue(link, 'json') === undefined ? undefined : values[field];
};

/** Stands for the URL of the app, which is put before the paths of links once they are sent. */
const ANY_APP = 'https://app.invalid';

/** What the templates of a layout hold for a record, by the name of their column. */
const filler = (template: readonly DeliveryTemplateColumn[] | null) => {
  const sources = new Map(templatedColumns(template).map(({ name, source }) => [name, source]));
  return (entity: ExportedEntity, column: string) => {
    const source = sources.get(column);
    return source && columnValue(source, withLinkUrls(entity, ANY_APP), 'json');
  };
};

/**
 * Tells the records that keep to the rules from those that do not, or that lack the category the
 * channel requires or fail a check that blocks.
 */
export const validateDelivery = (
  entities: ExportedEntity[],
  rules: readonly DeliveryValidationRule[],
  template: readonly DeliveryTemplateColumn[] | null = null,
  /** All there is of a record that is exported in part */
  wholeOf: (entity: ExportedEntity) => ExportedEntity = entity => entity
) => {
  if (
    rules.length === 0 &&
    !entities.some(entity => entity.missing_category || entity.failed_checks)
  ) {
    return { accepted: entities, rejections: [], rejectedRecords: 0 };
  }

  const filled = filler(template);
  const accepted: ExportedEntity[] = [];
  const rejections: DeliveryRejection[] = [];
  for (const entity of entities) {
    const before = rejections.length;
    if (entity.missing_category) {
      rejections.push({
        entity_id: entity.entity_id,
        field: 'category',
        reason: { code: 'required' }
      });
    }
    for (const { name, message } of entity.failed_checks ?? []) {
      rejections.push({
        entity_id: entity.entity_id,
        field: name,
        reason: { code: 'check', message }
      });
    }
    for (const rule of rules) {
      const { field } = rule;
      const value =
        rule.of === 'column' ? filled(wholeOf(entity), field) : checkedValue(entity, field);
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

const VALIDATORS: Record<FeedFormat | 'google_merchant', typeof validateFeed> = {
  google_merchant: validateFeed,
  google_xml: validateFeed,
  openai_jsonl: validateOpenAiFeed,
  bmecat_xml: validateBmecatFeed
};

/** The rules of the target, and what its format requires, as one report. */
export const checkDelivery = (
  entities: ExportedEntity[],
  target: {
    format: DeliveryFormat;
    validation_rules: readonly DeliveryValidationRule[];
    output_template: readonly DeliveryTemplateColumn[] | null;
  }
) => {
  const checked = validateDelivery(entities, target.validation_rules, target.output_template);
  if (!isFeedFormat(target.format) && target.format !== 'google_merchant') return checked;
  const refused = VALIDATORS[target.format](
    entities.map(entity => withLinkUrls(entity, ANY_APP)),
    target.output_template
  );
  const refusedIds = new Set(refused.map(rejection => rejection.entity_id));
  const accepted = checked.accepted.filter(entity => !refusedIds.has(entity.entity_id));
  return {
    accepted,
    rejections: [...checked.rejections, ...refused],
    rejectedRecords: entities.length - accepted.length
  };
};
