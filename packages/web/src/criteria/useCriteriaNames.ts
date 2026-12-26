import { useQueries, useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { formatStoredValue, referencedIds } from '../attributeTypes/formatStoredValue';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { entityFacetQuery } from '../catalog/entitySearchQueries';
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
  const {
    entity_type_id: entityTypeId,
    applies_to,
    any_of = [],
    conditions = [],
    ...filter
  } = criteria;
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
      enabled: criteria.uncategorized_tree !== undefined
    }).data ?? [];
  const categories = useQueries({
    queries: (criteria.category_ids ?? []).map(id => categoryQuery(workspace, id))
  }).flatMap(result => result.data ?? []);
  // The facet knows the titles of the records that a reference attribute refers to
  const references = [criteria, ...any_of]
    .flatMap(one => one.attribute_filters ?? [])
    .map(one => one.attribute_id)
    .filter(id => attributes.find(one => one.id === id)?.type === 'entity_reference');
  const titles = useQueries({
    // Facets are about records, which need not match what is asked of their variants
    queries: references.map(id =>
      entityFacetQuery(workspace, entityTypeId, applies_to === 'variants' ? {} : filter, id)
    )
  });
  const attributeOf = (id: string) => attributes.find(attribute => attribute.id === id);
  const referred = conditions.map(condition =>
    referencedIds(
      condition.operator === 'equals' ? condition.value : undefined,
      attributeOf(condition.attribute_id)
    )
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
      const title = titles[references.indexOf(id)]?.data?.find(one => one.value === value)?.label;
      const attribute = attributeOf(id);
      return title ?? (attribute ? facetLabel(attribute, value) : value);
    },
    stored: (id, value) => formatStoredValue(value, attributeOf(id), resolve),
    bound: (id, bound) => {
      const attribute = attributeOf(id);
      const measure = attribute && measureOf(attribute);
      return [fromBaseAmount(bound, measure), measure?.unit].filter(Boolean).join(' ');
    }
  };
};
