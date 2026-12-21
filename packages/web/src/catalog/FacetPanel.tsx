import { fromDecimalText, toDecimalText } from '../i18n/decimalText';
import { format, t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { EntityType, Family } from '@hyllahq/api-types/entityTypesContract';
import type { EntitySearchFilterInput, FacetValue } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import {
  LISTING_STATUSES,
  SIGNAL_KINDS,
  type SignalKind
} from '@hyllahq/api-types/signalsContract';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQueries, useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { attributeGroupsQuery } from '../attributes/attributeQueries';
import { categoriesQuery, categoryTreesQuery } from '../categories/categoryQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { CatalogSearch } from './CatalogPage';
import { entityFacetQuery } from './entitySearchQueries';
import styles from './FacetPanel.module.css';
import {
  categoryPathIds,
  fromBaseAmount,
  type Measure,
  shownFacetAttributes,
  toBaseAmount,
  visibleCategories,
  withAttributeFilter
} from './facetFilters';
import { useAddedFacets } from './facetPreferences';
import { kindLabel, statusLabel } from './signalFormat';
import { NO_SIGNAL } from './signalSearch';

const filterOfType = (attribute: Attribute) => findAttributeType(attribute.type)?.filter;

export const isFacetAttribute = (attribute: Attribute) => filterOfType(attribute) !== undefined;

/**
 * The attributes shown as facets: only active, filterable attributes belonging to a group that
 * the entity type or any of its families (or the selected family) uses.
 */
export const facetAttributesOf = (
  attributes: readonly Attribute[],
  entityType: Pick<EntityType, 'id' | 'base_group_ids'>,
  families: readonly Pick<Family, 'id' | 'group_ids'>[],
  familyIds: readonly string[] = []
) => {
  const selected = families.filter(family => familyIds.includes(family.id));
  const groupIds = new Set([
    ...entityType.base_group_ids,
    ...(selected.length > 0 ? selected : families).flatMap(family => family.group_ids)
  ]);
  return attributes.filter(
    attribute =>
      !attribute.archived &&
      isFacetAttribute(attribute) &&
      (attribute.scope.kind !== 'entity_type' || attribute.scope.id === entityType.id) &&
      attribute.group_ids.some(id => groupIds.has(id))
  );
};

/** The values of an attribute as a facet or a filter chip names them. */
export const facetLabel = (attribute: Attribute, value: string) => {
  // A facet value is the text of one value, which the type reads as it reads a CSV cell
  const type = findAttributeType(attribute.type);
  if (type?.filter !== 'choice') return value;
  return type.display(type.fromCell(value, attribute.config), attribute.config) ?? value;
};

export const measureOf = (attribute: Attribute): Measure | undefined =>
  attribute.type === 'measurement'
    ? { family: attribute.config.family, unit: attribute.config.default_unit }
    : undefined;

type FacetProps = {
  entityTypeId: string;
  filter: EntitySearchFilterInput;
};

const SHORT_LIST = 5;
const ALL = 'all';

const useFacet = ({ entityTypeId, filter }: FacetProps, facetId: string) => {
  const workspace = useWorkspaceId();
  return useQuery(entityFacetQuery(workspace, entityTypeId, filter, facetId));
};

/** One facet: a heading that folds its values in and out, and what can be done to it as a whole. */
const Facet = ({
  title,
  defaultOpen,
  forceOpen = false,
  selected,
  onClear,
  onRemove,
  children
}: {
  title: string;
  defaultOpen: boolean;
  /** Open whatever was chosen, as while the user is looking for a filter */
  forceOpen?: boolean;
  selected: boolean;
  onClear: () => void;
  onRemove?: () => void;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const shown = open || forceOpen;
  return (
    <section className={styles.facet} aria-label={title}>
      <div className={styles.facetHead}>
        <button
          type="button"
          className={styles.facetToggle}
          aria-expanded={shown}
          onClick={() => setOpen(!shown)}
        >
          <span className={styles.chevron} data-open={shown} aria-hidden="true">
            <ChevronRightIcon />
          </span>
          {title}
        </button>
        {selected && (
          <button
            type="button"
            className={styles.clear}
            aria-label={t('catalog.clearFacet', { facet: title })}
            onClick={onClear}
          >
            {t('catalog.clear')}
          </button>
        )}
        {onRemove && (
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label={t('catalog.removeFacet', { facet: title })}
            onClick={onRemove}
          >
            <CloseIcon />
          </Button>
        )}
      </div>
      {shown && <div className={styles.facetBody}>{children}</div>}
    </section>
  );
};

/** One value that can be chosen on its own: choosing it again takes it away. */
const Choice = ({
  label,
  count,
  chosen,
  onChoose
}: {
  label: string;
  /** Left out for a choice that is not counted */
  count?: number;
  chosen: boolean;
  onChoose: (chosen: boolean) => void;
}) => (
  <button
    type="button"
    className={styles.value}
    aria-pressed={chosen}
    data-empty={count === 0 && !chosen}
    onClick={() => onChoose(!chosen)}
  >
    <span className={styles.name}>{label}</span>
    {count !== undefined && <span className={styles.count}>{format().number(count)}</span>}
  </button>
);

const countOf = (values: readonly FacetValue[] | undefined, value: string) =>
  values?.find(candidate => candidate.value === value)?.count ?? 0;

/** The chosen ids with one added or taken away; none left is undefined, so the filter is off. */
const withChoice = (chosen: readonly string[], id: string, on: boolean) => {
  const next = on ? [...chosen.filter(other => other !== id), id] : chosen.filter(o => o !== id);
  return next.length === 0 ? undefined : next;
};

const Families = ({
  families,
  chosen,
  onChoose,
  ...facet
}: FacetProps & {
  families: readonly { id: string; label: string }[];
  chosen: readonly string[];
  onChoose: (families: string[] | undefined) => void;
}) => {
  const counts = useFacet(facet, 'family');
  return (
    <div className={styles.values}>
      {families.map(family => (
        <Choice
          key={family.id}
          label={family.label}
          count={countOf(counts.data, family.id)}
          chosen={chosen.includes(family.id)}
          onChoose={next => onChoose(withChoice(chosen, family.id, next))}
        />
      ))}
    </div>
  );
};

/** The categories of the trees that records of the search are in, one tree at a time. */
const Categories = ({
  chosen,
  onChoose,
  ...facet
}: FacetProps & {
  chosen: readonly string[];
  onChoose: (categories: string[] | undefined) => void;
}) => {
  const workspace = useWorkspaceId();
  const trees = useQuery(categoryTreesQuery(workspace));
  // Imported taxonomies are too large to list as facets
  const treeList = (trees.data ?? []).filter(tree => tree.source === null);
  const categories = useQueries({
    queries: treeList.map(tree => categoriesQuery(workspace, tree.code))
  });
  const counts = useFacet(facet, 'category');
  const [picked, setPicked] = useState<string>();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const holdingChosen = treeList.findIndex((_, index) =>
    categories[index]?.data?.some(one => chosen.includes(one.id))
  );
  const index = Math.max(
    0,
    picked === undefined ? holdingChosen : treeList.findIndex(tree => tree.code === picked)
  );
  const all = categories[index]?.data ?? [];
  // A category is listed when records are in it or below it, or when it is the chosen one, and so
  // are the categories above it, which keep it reachable
  const wanted = new Set(
    all
      .filter(category => countOf(counts.data, category.id) > 0 || chosen.includes(category.id))
      .flatMap(category => categoryPathIds(all, category.id))
  );
  const listed = all.filter(category => wanted.has(category.id));
  // The way down to each chosen category is open
  const open = new Set([...expanded, ...chosen.flatMap(id => categoryPathIds(all, id).slice(1))]);
  const rows = visibleCategories(listed, open);
  const parents = new Set(listed.map(category => category.parent_id));
  const toggle = (id: string) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setExpanded(next);
  };
  if (treeList.length === 0 || (rows.length === 0 && treeList.length === 1))
    return <span className={styles.note}>{t('catalog.noCategorizedRecords')}</span>;
  return (
    <>
      {treeList.length > 1 && (
        <Select
          items={treeList.map(tree => ({ value: tree.code, label: tree.label }))}
          value={treeList[index]?.code}
          onValueChange={value => setPicked(String(value))}
        >
          <SelectTrigger aria-label={t('catalog.categoryTree')} size="sm" />
          <SelectContent>
            {treeList.map(tree => (
              <SelectItem key={tree.code} value={tree.code}>
                {tree.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {rows.length === 0 ? (
        <span className={styles.note}>{t('catalog.noCategorizedRecords')}</span>
      ) : (
        <div className={styles.values}>
          {rows.map(({ category, depth }) => (
            <div
              key={category.id}
              className={styles.node}
              style={{ paddingInlineStart: `${depth * 0.75}rem` }}
            >
              {parents.has(category.id) ? (
                <button
                  type="button"
                  className={styles.nodeToggle}
                  aria-expanded={open.has(category.id)}
                  aria-label={t('catalog.toggleCategory', { category: category.label })}
                  onClick={() => toggle(category.id)}
                >
                  <span className={styles.chevron} data-open={open.has(category.id)}>
                    <ChevronRightIcon />
                  </span>
                </button>
              ) : (
                <span className={styles.nodeToggle} />
              )}
              <Choice
                label={category.label}
                count={countOf(counts.data, category.id)}
                chosen={chosen.includes(category.id)}
                onChoose={next => onChoose(withChoice(chosen, category.id, next))}
              />
            </div>
          ))}
        </div>
      )}
      {chosen.length > 0 && (
        <span className={styles.note}>{t('catalog.categoryIncludesBelow')}</span>
      )}
    </>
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
  const [all, setAll] = useState(false);
  // Chosen values stay listed when nothing has them any more
  const values: FacetValue[] = [
    ...(counts.data ?? []),
    ...chosen.filter(value => countOf(counts.data, value) === 0).map(value => ({ value, count: 0 }))
  ];
  if (counts.data && values.length === 0) {
    return <span className={styles.note}>{t('catalog.noValues')}</span>;
  }
  if (attribute.type === 'boolean') {
    // Yes or no, or either
    const current = chosen[0];
    return (
      <fieldset aria-label={attribute.label} className={styles.segmented}>
        {[
          { value: undefined, label: t('catalog.any') },
          { value: 'true', label: t('common.yes') },
          { value: 'false', label: t('common.no') }
        ].map(({ value, label }) => (
          <button
            key={label}
            type="button"
            aria-pressed={current === value}
            onClick={() => onChange(value === undefined ? [] : [value])}
          >
            {label}
            {value !== undefined && (
              <span className={styles.count}> {format().number(countOf(counts.data, value))}</span>
            )}
          </button>
        ))}
      </fieldset>
    );
  }
  const listed = values.filter(
    ({ value }, index) => all || index < SHORT_LIST || chosen.includes(value)
  );
  return (
    <div className={styles.values}>
      {listed.map(({ value, count, label }) => (
        <div
          key={value}
          className={styles.value}
          data-empty={count === 0 && !chosen.includes(value)}
        >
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
            {label ?? facetLabel(attribute, value)}
          </Checkbox>
          <span className={styles.count}>{format().number(count)}</span>
        </div>
      ))}
      {values.length > SHORT_LIST && (
        <button type="button" className={styles.more} onClick={() => setAll(!all)}>
          {all
            ? t('catalog.showFewer')
            : t('catalog.showMore', { extra: values.length - SHORT_LIST })}
        </button>
      )}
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
  // Dates are written by the date picker; amounts are shown with the user's decimal separator
  const shown = attribute.type === 'date' ? (text: string) => text : toDecimalText;
  const read = attribute.type === 'date' ? (text: string) => text : fromDecimalText;
  const applied = {
    min: shown(fromBaseAmount(min, measure)),
    max: shown(fromBaseAmount(max, measure))
  };
  const [typed, setTyped] = useState(applied);
  useEffect(() => setTyped({ min: applied.min, max: applied.max }), [applied.min, applied.max]);
  const apply = () => {
    if (typed.min === applied.min && typed.max === applied.max) return;
    onChange({
      min: toBaseAmount(read(typed.min), measure),
      max: toBaseAmount(read(typed.max), measure)
    });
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
      {bound('min', t('catalog.boundFrom'))}
      {bound('max', t('catalog.boundTo'))}
      {measure && <span className={styles.count}>{measure.unit}</span>}
    </div>
  );
};

/** Completeness is scored for one channel and locale at a time; that is chosen here. */
const Completeness = ({
  scorings,
  scoring,
  search,
  onChange
}: {
  scorings: readonly { value: string; label: string }[];
  scoring: string | undefined;
  search: CatalogSearch;
  onChange: (next: Partial<CatalogSearch>) => void;
}) => (
  <>
    <Select
      items={[{ value: ALL, label: t('catalog.notScored') }, ...scorings]}
      value={scoring ?? ALL}
      onValueChange={value => {
        const [channel, locale] = String(value).split('|');
        onChange({
          completenessChannel: value === ALL ? undefined : channel,
          completenessLocale: value === ALL ? undefined : (locale ?? ''),
          incomplete: value === ALL ? undefined : search.incomplete
        });
      }}
    >
      <SelectTrigger aria-label={t('catalog.completenessFor')} size="sm" />
      <SelectContent>
        <SelectItem value={ALL}>{t('catalog.notScored')}</SelectItem>
        {scorings.map(option => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
    {scoring !== undefined && (
      <div className={styles.values}>
        <Choice
          label={t('catalog.incompleteOnly')}
          chosen={search.incomplete === true}
          onChoose={chosen => onChange({ incomplete: chosen ? true : undefined })}
        />
      </div>
    )}
  </>
);

/** The signal a channel reports to filter and sort the records by: its latest value counts. */
const SignalFilter = ({
  channels,
  search,
  onChange
}: {
  channels: readonly { code: string; label: string }[];
  search: CatalogSearch;
  onChange: (next: Partial<CatalogSearch>) => void;
}) => {
  const kind = search.signalKind;
  // A return rate is typed as a percentage and kept as a share
  const scale = kind === 'return_rate' ? 100 : 1;
  const shown = (value: number | undefined) =>
    value === undefined ? '' : toDecimalText(String(Math.round(value * scale * 1e6) / 1e6));
  const applied = { min: shown(search.signalMin), max: shown(search.signalMax) };
  const [typed, setTyped] = useState(applied);
  useEffect(() => setTyped({ min: applied.min, max: applied.max }), [applied.min, applied.max]);
  const read = (text: string) => {
    const number = Number(fromDecimalText(text.trim()));
    return text.trim() === '' || !Number.isFinite(number) ? undefined : number / scale;
  };
  const apply = () => {
    if (typed.min === applied.min && typed.max === applied.max) return;
    onChange({ signalMin: read(typed.min), signalMax: read(typed.max) });
  };
  const bound = (key: 'min' | 'max', label: string) => (
    <Input
      size="sm"
      inputMode="decimal"
      aria-label={`${kind === undefined ? '' : kindLabel(kind)} ${label}`}
      placeholder={label}
      value={typed[key]}
      onChange={event => setTyped({ ...typed, [key]: event.target.value })}
      onBlur={apply}
      onKeyDown={event => event.key === 'Enter' && apply()}
    />
  );
  const chosenStatuses = search.signalStatuses ?? [];
  return (
    <>
      <Select
        items={[
          { value: ALL, label: t('signals.anyChannel') },
          ...channels.map(channel => ({ value: channel.code, label: channel.label }))
        ]}
        value={search.signalChannel ?? ALL}
        onValueChange={value =>
          onChange(
            value === ALL
              ? NO_SIGNAL
              : { signalChannel: String(value), signalKind: kind ?? 'rating' }
          )
        }
      >
        <SelectTrigger aria-label={t('signals.filterChannel')} size="sm" />
        <SelectContent>
          <SelectItem value={ALL}>{t('signals.anyChannel')}</SelectItem>
          {channels.map(channel => (
            <SelectItem key={channel.code} value={channel.code}>
              {channel.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {search.signalChannel !== undefined && kind !== undefined && (
        <>
          <Select
            items={SIGNAL_KINDS.map(one => ({ value: one, label: kindLabel(one) }))}
            value={kind}
            onValueChange={value =>
              onChange({
                ...NO_SIGNAL,
                signalChannel: search.signalChannel,
                signalKind: value as SignalKind
              })
            }
          >
            <SelectTrigger aria-label={t('signals.filterKind')} size="sm" />
            <SelectContent>
              {SIGNAL_KINDS.map(one => (
                <SelectItem key={one} value={one}>
                  {kindLabel(one)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {kind === 'listing_status' ? (
            <div className={styles.values}>
              {LISTING_STATUSES.map(status => (
                <Choice
                  key={status}
                  label={statusLabel(status)}
                  chosen={chosenStatuses.includes(status)}
                  onChoose={chosen => {
                    const next = chosen
                      ? [...chosenStatuses, status]
                      : chosenStatuses.filter(one => one !== status);
                    onChange({ signalStatuses: next.length === 0 ? undefined : next });
                  }}
                />
              ))}
            </div>
          ) : (
            <>
              <div className={styles.range}>
                {bound('min', t('signals.atLeast'))}
                {bound('max', t('signals.atMost'))}
                {kind === 'return_rate' && <span className={styles.count}>%</span>}
              </div>
              <div className={styles.values}>
                <Choice
                  label={t('signals.sortLowest')}
                  chosen={search.signalSort === 'asc'}
                  onChoose={chosen => onChange({ signalSort: chosen ? 'asc' : undefined })}
                />
                <Choice
                  label={t('signals.sortHighest')}
                  chosen={search.signalSort === 'desc'}
                  onChoose={chosen => onChange({ signalSort: chosen ? 'desc' : undefined })}
                />
              </div>
            </>
          )}
          <p className={styles.note}>{t('signals.filterNote')}</p>
        </>
      )}
    </>
  );
};

/** Every attribute that can be a facet, to pick the ones to add by. */
const AddFacet = ({
  candidates,
  shown,
  onAdd,
  onBack
}: {
  candidates: readonly Attribute[];
  shown: ReadonlySet<string>;
  onAdd: (attribute: Attribute) => void;
  onBack: () => void;
}) => {
  const workspace = useWorkspaceId();
  const groups = useQuery(attributeGroupsQuery(workspace));
  const [typed, setTyped] = useState('');
  const needle = typed.trim().toLowerCase();
  const matching = candidates.filter(attribute => attribute.label.toLowerCase().includes(needle));
  const sections = (groups.data ?? [])
    .map(group => ({
      group,
      attributes: matching.filter(attribute => attribute.group_ids[0] === group.id)
    }))
    .filter(({ attributes }) => attributes.length > 0);
  return (
    <section className={styles.panel} aria-label={t('catalog.addFilter')}>
      <div className={styles.header}>
        <Button
          variant="ghost"
          tone="neutral"
          size="sm"
          aria-label={t('catalog.backToFilters')}
          onClick={onBack}
        >
          <span className={styles.chevron} data-open="false" style={{ rotate: '180deg' }}>
            <ChevronRightIcon />
          </span>
        </Button>
        <span className={styles.heading}>{t('catalog.addAFilter')}</span>
      </div>
      <Input
        size="sm"
        type="search"
        aria-label={t('catalog.searchAttributes')}
        placeholder={t('catalog.searchAttributesCount', { total: candidates.length })}
        value={typed}
        onChange={event => setTyped(event.target.value)}
      />
      <div className={styles.scroll}>
        {sections.map(({ group, attributes }) => (
          <div key={group.id}>
            <div className={styles.groupTitle}>{group.label}</div>
            {attributes.map(attribute => (
              <button
                key={attribute.id}
                type="button"
                className={styles.candidate}
                disabled={shown.has(attribute.id)}
                onClick={() => onAdd(attribute)}
              >
                <span className={styles.name}>
                  {attribute.label}
                  <span className={styles.count}>
                    {' '}
                    {findAttributeType(attribute.type)?.label ?? attribute.type}
                  </span>
                </span>
                <span className={styles.cta}>
                  {shown.has(attribute.id) ? t('catalog.added') : t('catalog.add')}
                </span>
              </button>
            ))}
          </div>
        ))}
        {sections.length === 0 && (
          <span className={styles.note}>{t('catalog.noAttributeMatches')}</span>
        )}
      </div>
      <p className={styles.note}>{t('catalog.addedFiltersStayOnThisList')}</p>
    </section>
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
  candidates,
  scorings,
  scoring,
  channels,
  locales,
  catalogs,
  anyFilter,
  onClearAll,
  onHide
}: FacetProps & {
  search: CatalogSearch;
  onSearchChange: (search: CatalogSearch) => void;
  families: readonly { id: string; label: string }[];
  /** The attributes that can be facets; the ones shown are the user's pick */
  candidates: readonly Attribute[];
  scorings: readonly { value: string; label: string }[];
  scoring: string | undefined;
  channels: readonly { code: string; label: string }[];
  locales: readonly { code: string; label: string }[];
  catalogs: readonly { code: string; label: string }[];
  anyFilter: boolean;
  onClearAll: () => void;
  onHide: () => void;
}) => {
  const workspace = useWorkspaceId();
  const added = useAddedFacets(workspace, entityTypeId);
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState('');
  const facet = { entityTypeId, filter };
  const change = (next: Partial<CatalogSearch>) =>
    onSearchChange({ ...search, ...next, page: undefined });
  const filters = search.attributes ?? [];
  const attributes = shownFacetAttributes(candidates, added.ids, filters);

  if (adding) {
    return (
      <AddFacet
        candidates={candidates}
        shown={new Set(attributes.map(attribute => attribute.id))}
        onAdd={attribute => {
          added.add(attribute.id);
          setAdding(false);
        }}
        onBack={() => setAdding(false)}
      />
    );
  }

  const needle = typed.trim().toLowerCase();
  const found = (title: string) => needle === '' || title.toLowerCase().includes(needle);
  const record = [
    families.length > 1 && found(t('common.family')) && (
      <Facet
        key="family"
        title={t('common.family')}
        defaultOpen
        forceOpen={needle !== ''}
        selected={search.families !== undefined}
        onClear={() => change({ families: undefined })}
      >
        <Families
          {...facet}
          families={families}
          chosen={search.families ?? []}
          onChoose={chosenFamilies => change({ families: chosenFamilies })}
        />
      </Facet>
    ),
    catalogs.length > 0 && found(t('common.catalog')) && (
      <Facet
        key="catalog"
        title={t('common.catalog')}
        defaultOpen={search.catalog !== undefined}
        forceOpen={needle !== ''}
        selected={search.catalog !== undefined}
        onClear={() => change({ catalog: undefined })}
      >
        <div className={styles.values}>
          {catalogs.map(catalog => (
            <Choice
              key={catalog.code}
              label={catalog.label}
              chosen={search.catalog === catalog.code}
              onChoose={chosen => change({ catalog: chosen ? catalog.code : undefined })}
            />
          ))}
        </div>
      </Facet>
    ),
    found(t('catalog.category')) && (
      <Facet
        key="category"
        title={t('catalog.category')}
        defaultOpen
        forceOpen={needle !== ''}
        selected={search.categories !== undefined}
        onClear={() => change({ categories: undefined })}
      >
        <Categories
          {...facet}
          chosen={search.categories ?? []}
          onChoose={chosenCategories => change({ categories: chosenCategories })}
        />
      </Facet>
    )
  ];
  const quality = [
    scorings.length > 0 && found(t('common.completeness')) && (
      <Facet
        key="completeness"
        title={t('common.completeness')}
        defaultOpen={scoring !== undefined}
        forceOpen={needle !== ''}
        selected={scoring !== undefined}
        onClear={() =>
          change({
            completenessChannel: undefined,
            completenessLocale: undefined,
            incomplete: undefined
          })
        }
      >
        <Completeness scorings={scorings} scoring={scoring} search={search} onChange={change} />
      </Facet>
    ),
    channels.length > 0 && found(t('signals.filter')) && (
      <Facet
        key="signals"
        title={t('signals.filter')}
        defaultOpen={search.signalChannel !== undefined}
        forceOpen={needle !== ''}
        selected={search.signalChannel !== undefined}
        onClear={() => change(NO_SIGNAL)}
      >
        <SignalFilter channels={channels} search={search} onChange={change} />
      </Facet>
    ),
    locales.length > 0 && found(t('catalog.translation')) && (
      <Facet
        key="translation"
        title={t('catalog.translation')}
        defaultOpen={search.outdated !== undefined}
        forceOpen={needle !== ''}
        selected={search.outdated !== undefined}
        onClear={() => change({ outdated: undefined })}
      >
        <div className={styles.values}>
          {locales.map(locale => (
            <Choice
              key={locale.code}
              label={t('catalog.outdatedIn', { locale: locale.label })}
              chosen={search.outdated === locale.code}
              onChoose={chosen => change({ outdated: chosen ? locale.code : undefined })}
            />
          ))}
        </div>
      </Facet>
    )
  ];
  const own = attributes
    .filter(attribute => found(attribute.label))
    .map(attribute => {
      const current = filters.find(one => one.attribute_id === attribute.id);
      const set = (next: { values?: string[]; min?: string; max?: string }) =>
        change({ attributes: withAttributeFilter(filters, attribute.id, next) });
      return (
        <Facet
          key={attribute.id}
          title={attribute.label}
          defaultOpen={current !== undefined}
          forceOpen={needle !== ''}
          selected={current !== undefined}
          onClear={() => set({})}
          onRemove={() => {
            set({});
            added.remove(attribute.id);
          }}
        >
          {filterOfType(attribute) === 'choice' ? (
            <Options
              {...facet}
              attribute={attribute}
              chosen={current?.values ?? []}
              onChange={values => set({ values })}
            />
          ) : (
            <Range attribute={attribute} min={current?.min} max={current?.max} onChange={set} />
          )}
        </Facet>
      );
    });
  const sections = [
    { title: t('catalog.facetsRecord'), facets: record.filter(Boolean) },
    { title: t('catalog.facetsQuality'), facets: quality.filter(Boolean) },
    { title: t('catalog.facetsAttributes'), facets: own }
  ].filter(({ facets }) => facets.length > 0);
  return (
    <section className={styles.panel} aria-label={t('catalog.filters')}>
      <div className={styles.header}>
        <span className={styles.heading}>{t('catalog.filters')}</span>
        <button
          type="button"
          className={`${styles.clear} ${styles.clearAll}`}
          disabled={!anyFilter}
          onClick={onClearAll}
        >
          {t('catalog.clearAll')}
        </button>
        <span className={styles.spacer} />
        <Button
          variant="ghost"
          tone="neutral"
          size="sm"
          aria-label={t('catalog.hideFilters')}
          onClick={onHide}
        >
          <ChevronLeftIcon />
        </Button>
      </div>
      <Input
        size="sm"
        type="search"
        aria-label={t('catalog.findAFilter')}
        placeholder={t('catalog.findAFilter')}
        value={typed}
        onChange={event => setTyped(event.target.value)}
      />
      <div className={styles.scroll}>
        {sections.map(({ title, facets }) => (
          <div key={title}>
            <div className={styles.groupTitle}>{title}</div>
            {facets}
          </div>
        ))}
        {sections.length === 0 && (
          <span className={styles.note}>{t('catalog.noFilterMatches')}</span>
        )}
      </div>
      <Button variant="outline" tone="neutral" size="sm" onClick={() => setAdding(true)}>
        {t('catalog.addFilterOnAnyAttribute')}
      </Button>
    </section>
  );
};
