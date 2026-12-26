import type { ModelCriteria, ModelDocument } from '@hyllahq/api-types/modelTransferContract';
import {
  formatStoredValue,
  type NameResolvers,
  referencedIds
} from '../attributeTypes/formatStoredValue';
import { facetLabel, measureOf } from '../catalog/FacetPanel';
import { fromBaseAmount } from '../catalog/facetFilters';
import type { Criteria, CriteriaNames } from '../criteria/criteriaWords';

/** The criteria in the form that is put into words, where codes stand in for the ids. */
export const criteriaByCode = ({
  entity_type,
  applies_to,
  record_filter: { match, conditions }
}: ModelCriteria): Criteria => ({
  entity_type_id: entity_type,
  applies_to,
  record_filter: {
    match,
    conditions: conditions.map(condition => {
      if (condition.field !== 'attribute') return condition;
      const { attribute, ...rest } = condition;
      return { ...rest, attribute_id: attribute };
    })
  }
});

const attributeIn = (models: readonly ModelDocument[], code: string) =>
  models.flatMap(model => model.attributes ?? []).find(attribute => attribute.code === code);

/** The records that the criteria ask for, so that their names can be loaded. */
export const recordsAskedFor = (
  { record_filter }: ModelCriteria,
  models: readonly ModelDocument[]
) =>
  record_filter.conditions.flatMap(condition =>
    condition.field !== 'attribute'
      ? []
      : referencedIds(
          'values' in condition
            ? condition.values
            : 'value' in condition
              ? condition.value
              : undefined,
          attributeIn(models, condition.attribute)
        ).entity
  );

/**
 * How the codes in criteria read, by the first of the models that has what they name. One that
 * none has is shown as its code.
 */
export const modelCriteriaNames = (
  { entity_type }: ModelCriteria,
  models: readonly ModelDocument[],
  resolve: NameResolvers = {}
): CriteriaNames => {
  const labelIn =
    (section: 'entity_types' | 'catalogs' | 'category_trees' | 'channels' | 'locales') =>
    (code: string) =>
      models
        .flatMap((model): { code: string; label: string }[] => model[section] ?? [])
        .find(item => item.code === code)?.label ?? code;
  return {
    entityType: labelIn('entity_types'),
    family: code =>
      models
        .flatMap(model => model.families ?? [])
        .find(family => family.entity_type === entity_type && family.code === code)?.label ?? code,
    catalog: labelIn('catalogs'),
    // Smart categories cannot ask about categories
    category: code => code,
    tree: labelIn('category_trees'),
    channel: labelIn('channels'),
    locale: labelIn('locales'),
    attribute: code => attributeIn(models, code)?.label ?? code,
    value: (code, value) => {
      const attribute = attributeIn(models, code);
      if (attribute?.type === 'entity_reference') return resolve.entity?.(value) ?? value;
      return attribute ? facetLabel(attribute, value) : value;
    },
    stored: (code, value) => formatStoredValue(value, attributeIn(models, code), resolve),
    bound: (code, bound) => {
      const attribute = attributeIn(models, code);
      const measure = attribute && measureOf(attribute);
      return [fromBaseAmount(bound, measure), measure?.unit].filter(Boolean).join(' ');
    }
  };
};
