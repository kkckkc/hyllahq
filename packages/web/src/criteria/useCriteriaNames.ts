import { useQueries, useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { formatStoredValue, referencedIds } from '../attributeTypes/formatStoredValue';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { facetLabel, measureOf } from '../catalog/FacetPanel';
import { fromBaseAmount } from '../catalog/facetFilters';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryQuery, categoryTreesQuery } from '../categories/categoryQueries';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { Criteria, CriteriaNames } from './criteriaWords';

/** How the ids and codes in the criteria read, once what they name is loaded. */
export const useCriteriaNames = (criteria: Criteria): CriteriaNames => {
  const workspace = useWorkspaceId();
  const { entity_type_id: entityTypeId, record_filter } = criteria;
  const { conditions } = record_filter;
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families =
    useQuery({ ...familiesQuery(workspace, entityTypeId), enabled: entityTypeId !== '' }).data ??
    [];
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const trees =
    useQuery({
      ...categoryTreesQuery(workspace),
      enabled: conditions.some(one => one.field === 'uncategorized')
    }).data ?? [];
  const categories = useQueries({
    queries: conditions
      .flatMap(one => (one.field === 'category' ? one.values : []))
      .map(id => categoryQuery(workspace, id))
  }).flatMap(result => result.data ?? []);
  const attributeOf = (id: string) => attributes.find(attribute => attribute.id === id);
  const referred = conditions.flatMap(one =>
    one.field !== 'attribute'
      ? []
      : 'value' in one
        ? referencedIds(one.value, attributeOf(one.attribute_id))
        : 'values' in one && attributeOf(one.attribute_id)?.type === 'entity_reference'
          ? { entity: one.values, asset: [] }
          : []
  );
  const resolve = useRecordNames(workspace, {
    entity: referred.flatMap(found => found.entity),
    asset: referred.flatMap(found => found.asset)
  });
  const labelOf = (list: readonly { code: string; label: string }[]) => (code: string) =>
    list.find(one => one.code === code)?.label ?? code;

  return {
    entityType: id => types.find(type => type.id === id)?.label ?? id,
    family: id => families.find(family => family.id === id)?.label ?? id,
    catalog: labelOf(catalogs),
    category: id => categories.find(category => category.id === id)?.label ?? id,
    tree: labelOf(trees),
    channel: labelOf(channels),
    locale: labelOf(locales),
    attribute: id => attributeOf(id)?.label ?? id,
    value: (id, value) => {
      const attribute = attributeOf(id);
      if (attribute?.type === 'entity_reference') return resolve.entity?.(value) ?? value;
      return attribute ? facetLabel(attribute, value) : value;
    },
    stored: (id, value) => formatStoredValue(value, attributeOf(id), resolve),
    bound: (id, bound) => {
      const attribute = attributeOf(id);
      const measure = attribute && measureOf(attribute);
      return [fromBaseAmount(bound, measure), measure?.unit].filter(Boolean).join(' ');
    }
  };
};
