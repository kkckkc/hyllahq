import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntitySearchFilterInput, FacetValue } from '@hyllahq/api-types/entitiesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Input } from '@hyllahq/components/Input';
import { useQueries, useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { categoriesQuery, categoryTreesQuery } from '../categories/categoryQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { CatalogSearch } from './CatalogPage';
import { entityFacetQuery } from './entitySearchQueries';
import styles from './FacetPanel.module.css';
import {
  flattenCategories,
  fromBaseAmount,
  type Measure,
  toBaseAmount,
  withAttributeFilter
} from './facetFilters';

/** The attribute types with a fixed set of values, which are counted. */
const countedTypes: readonly string[] = ['select', 'multi_select', 'boolean'];
/** The attribute types filtered by a range. */
const rangeTypes: readonly string[] = ['number', 'measurement', 'date'];

export const isFacetAttribute = (attribute: Attribute) =>
  countedTypes.includes(attribute.type) || rangeTypes.includes(attribute.type);

/** The values of an attribute as a facet or a filter chip names them. */
export const facetLabel = (attribute: Attribute, value: string) => {
  if (attribute.type === 'boolean') return value === 'true' ? 'Yes' : 'No';
  if (attribute.type === 'select' || attribute.type === 'multi_select') {
    return attribute.config.options.find(option => option.code === value)?.label ?? value;
  }
  return value;
};

export const measureOf = (attribute: Attribute): Measure | undefined =>
  attribute.type === 'measurement'
    ? { family: attribute.config.family, unit: attribute.config.default_unit }
    : undefined;

type FacetProps = {
  entityTypeId: string;
  filter: EntitySearchFilterInput;
};

const useFacet = ({ entityTypeId, filter }: FacetProps, facetId: string) => {
  const workspace = useWorkspaceId();
  return useQuery(entityFacetQuery(workspace, entityTypeId, filter, facetId));
};

const Group = ({
  title,
  defaultOpen,
  children
}: {
  title: string;
  defaultOpen: boolean;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className={styles.group}
      open={open}
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary className={styles.title}>{title}</summary>
      {open && children}
    </details>
  );
};

/** One value that can be chosen on its own: choosing it again takes it away. */
const Choice = ({
  label,
  count,
  chosen,
  depth = 0,
  onChoose
}: {
  label: string;
  count: number;
  chosen: boolean;
  depth?: number;
  onChoose: (chosen: boolean) => void;
}) => (
  <button
    type="button"
    className={styles.value}
    style={{ paddingInlineStart: `${0.5 + depth * 0.75}rem` }}
    aria-pressed={chosen}
    onClick={() => onChoose(!chosen)}
  >
    <span className={styles.name}>{label}</span>
    <span className={styles.count}>{count}</span>
  </button>
);

const countOf = (values: readonly FacetValue[] | undefined, value: string) =>
  values?.find(candidate => candidate.value === value)?.count ?? 0;

const Families = ({
  families,
  chosen,
  onChoose,
  ...facet
}: FacetProps & {
  families: readonly { id: string; label: string }[];
  chosen: string | undefined;
  onChoose: (family: string | undefined) => void;
}) => {
  const counts = useFacet(facet, 'family');
  return (
    <div className={styles.values}>
      {families.map(family => (
        <Choice
          key={family.id}
          label={family.label}
          count={countOf(counts.data, family.id)}
          chosen={chosen === family.id}
          onChoose={next => onChoose(next ? family.id : undefined)}
        />
      ))}
    </div>
  );
};

/** The categories of every tree that records of the search are in. */
const Categories = ({
  chosen,
  onChoose,
  ...facet
}: FacetProps & {
  chosen: string | undefined;
  onChoose: (category: string | undefined) => void;
}) => {
  const workspace = useWorkspaceId();
  const trees = useQuery(categoryTreesQuery(workspace));
  const categories = useQueries({
    queries: (trees.data ?? []).map(tree => categoriesQuery(workspace, tree.code))
  });
  const counts = useFacet(facet, 'category');
  const shown = (trees.data ?? []).flatMap((tree, index) => {
    const listed = flattenCategories(categories[index]?.data ?? []).filter(
      ({ category }) => countOf(counts.data, category.id) > 0 || category.id === chosen
    );
    return listed.length > 0 ? [{ tree, listed }] : [];
  });
  if (shown.length === 0) return <span className={styles.note}>No categorized records</span>;
  return (
    <div className={styles.values}>
      {shown.map(({ tree, listed }) => (
        <div key={tree.code}>
          {shown.length > 1 && <span className={styles.note}>{tree.label}</span>}
          <div className={styles.values}>
            {listed.map(({ category, depth }) => (
              <Choice
                key={category.id}
                label={category.label}
                depth={depth}
                count={countOf(counts.data, category.id)}
                chosen={chosen === category.id}
                onChoose={next => onChoose(next ? category.id : undefined)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

const Options = ({
  attribute,
  chosen,
  onChange,
  ...facet
}: FacetProps & {
  attribute: Attribute;
  chosen: readonly string[];
  onChange: (values: string[]) => void;
}) => {
  const counts = useFacet(facet, attribute.id);
  // Chosen values stay listed when nothing has them any more
  const values = [
    ...(counts.data ?? []),
    ...chosen.filter(value => countOf(counts.data, value) === 0).map(value => ({ value, count: 0 }))
  ];
  if (counts.data && values.length === 0) {
    return <span className={styles.note}>No values</span>;
  }
  return (
    <div className={styles.values}>
      {values.map(({ value, count }) => (
        <div key={value} className={styles.value}>
          <Checkbox
            size="sm"
            className={styles.name}
            checked={chosen.includes(value)}
            onCheckedChange={checked =>
              onChange(
                checked === true ? [...chosen, value] : chosen.filter(other => other !== value)
              )
            }
          >
            {facetLabel(attribute, value)}
          </Checkbox>
          <span className={styles.count}>{count}</span>
        </div>
      ))}
    </div>
  );
};

/** From and to; applied on Enter or when the box is left. */
const Range = ({
  attribute,
  min,
  max,
  onChange
}: {
  attribute: Attribute;
  min: string | undefined;
  max: string | undefined;
  onChange: (range: { min: string; max: string }) => void;
}) => {
  const measure = measureOf(attribute);
  const applied = {
    min: fromBaseAmount(min, measure),
    max: fromBaseAmount(max, measure)
  };
  const [typed, setTyped] = useState(applied);
  useEffect(() => setTyped({ min: applied.min, max: applied.max }), [applied.min, applied.max]);
  const apply = () => {
    if (typed.min === applied.min && typed.max === applied.max) return;
    onChange({ min: toBaseAmount(typed.min, measure), max: toBaseAmount(typed.max, measure) });
  };
  const bound = (key: 'min' | 'max', label: string) => (
    <Input
      size="sm"
      type={attribute.type === 'date' ? 'date' : 'text'}
      inputMode={attribute.type === 'date' ? undefined : 'decimal'}
      aria-label={`${attribute.label} ${label}`}
      placeholder={label}
      value={typed[key]}
      onChange={event => setTyped({ ...typed, [key]: event.target.value })}
      onBlur={apply}
      onKeyDown={event => event.key === 'Enter' && apply()}
    />
  );
  return (
    <div className={styles.range}>
      {bound('min', 'from')}
      {bound('max', 'to')}
      {measure && <span className={styles.count}>{measure.unit}</span>}
    </div>
  );
};

/**
 * What the list can be narrowed by, with how many records have each value. A facet is counted
 * only while it is open.
 */
export const FacetPanel = ({
  entityTypeId,
  filter,
  search,
  onSearchChange,
  families,
  attributes
}: FacetProps & {
  search: CatalogSearch;
  onSearchChange: (search: CatalogSearch) => void;
  families: readonly { id: string; label: string }[];
  attributes: readonly Attribute[];
}) => {
  const facet = { entityTypeId, filter };
  const change = (next: Partial<CatalogSearch>) =>
    onSearchChange({ ...search, ...next, page: undefined });
  const filters = search.attributes ?? [];
  return (
    <section className={styles.panel} aria-label="Filters">
      {families.length > 1 && (
        <Group title="Family" defaultOpen>
          <Families
            {...facet}
            families={families}
            chosen={search.family}
            onChoose={family => change({ family })}
          />
        </Group>
      )}
      <Group title="Category" defaultOpen>
        <Categories
          {...facet}
          chosen={search.category}
          onChoose={category => change({ category })}
        />
      </Group>
      {attributes.map(attribute => {
        const current = filters.find(one => one.attribute_id === attribute.id);
        const set = (next: { values?: string[]; min?: string; max?: string }) =>
          change({ attributes: withAttributeFilter(filters, attribute.id, next) });
        return (
          <Group key={attribute.id} title={attribute.label} defaultOpen={current !== undefined}>
            {countedTypes.includes(attribute.type) ? (
              <Options
                {...facet}
                attribute={attribute}
                chosen={current?.values ?? []}
                onChange={values => set({ values })}
              />
            ) : (
              <Range attribute={attribute} min={current?.min} max={current?.max} onChange={set} />
            )}
          </Group>
        );
      })}
    </section>
  );
};
