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
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { attributeGroupsQuery } from '../attributes/attributeQueries';
import { categoriesQuery, categoryTreesQuery } from '../categories/categoryQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { CatalogSearch } from './CatalogPage';
import { entityFacetQuery } from './entitySearchQueries';
import styles from './FacetPanel.module.css';
import {
  type BuiltInFacetId,
  categoryPathIds,
  fromBaseAmount,
  type Measure,
  shownBuiltInFacets,
  shownFacetAttributes,
  toBaseAmount,
  visibleCategories,
  withAttributeFilter
} from './facetFilters';
import { useFacetPreferences } from './facetPreferences';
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

/** A facet that is not an attribute. */
type BuiltInFacet = {
  id: BuiltInFacetId;
  section: 'record' | 'quality';
  title: string;
  /** Whether there is anything to choose from */
  applies: boolean;
  /** Whether it narrows the list */
  selected: boolean;
  defaultOpen: boolean;
  /** What takes its filter off */
  cleared: Partial<CatalogSearch>;
  body: ReactNode;
};

/** Every filter there is, to pick the ones the panel shows. */
const CustomizeFacets = ({
  builtIns,
  candidates,
  shown,
  onToggleBuiltIn,
  onToggleAttribute,
  onReset,
  onBack
}: {
  builtIns: readonly BuiltInFacet[];
  candidates: readonly Attribute[];
  /** The ids of the built-in facets and attributes the panel shows */
  shown: ReadonlySet<string>;
  onToggleBuiltIn: (facet: BuiltInFacet, shown: boolean) => void;
  onToggleAttribute: (attribute: Attribute, shown: boolean) => void;
  onReset: () => void;
  onBack: () => void;
}) => {
  const workspace = useWorkspaceId();
  const groups = useQuery(attributeGroupsQuery(workspace));
  const [typed, setTyped] = useState('');
  // The button that opened this is gone, so the keyboard goes on from here
  const searchBox = useRef<HTMLInputElement>(null);
  useEffect(() => searchBox.current?.focus(), []);
  const needle = typed.trim().toLowerCase();
  const builtInRows = (section: BuiltInFacet['section']) =>
    builtIns
      .filter(facet => facet.section === section)
      .map(facet => ({
        id: facet.id as string,
        title: facet.title,
        type: undefined as string | undefined,
        onToggle: (next: boolean) => onToggleBuiltIn(facet, next)
      }));
  const sections = [
    { id: 'record', title: t('catalog.facetsRecord'), rows: builtInRows('record') },
    { id: 'quality', title: t('catalog.facetsQuality'), rows: builtInRows('quality') },
    ...(groups.data ?? []).map(group => ({
      id: group.id,
      title: group.label,
      rows: candidates
        .filter(attribute => attribute.group_ids[0] === group.id)
        .map(attribute => ({
          id: attribute.id,
          title: attribute.label,
          type: findAttributeType(attribute.type)?.label ?? attribute.type,
          onToggle: (next: boolean) => onToggleAttribute(attribute, next)
        }))
    }))
  ]
    .map(section => ({
      ...section,
      rows: section.rows.filter(row => row.title.toLowerCase().includes(needle))
    }))
    .filter(({ rows }) => rows.length > 0);
  return (
    <section className={styles.panel} aria-label={t('catalog.customizeFilters')}>
      <div className={styles.header}>
        <Button
          variant="ghost"
          tone="neutral"
          size="sm"
          aria-label={t('catalog.backToFilters')}
          onClick={onBack}
        >
          <ChevronLeftIcon />
        </Button>
        <span className={styles.heading}>{t('catalog.customizeFilters')}</span>
      </div>
      <Input
        ref={searchBox}
        size="sm"
        type="search"
        aria-label={t('catalog.findAFilter')}
        placeholder={t('catalog.findAFilter')}
        value={typed}
        onChange={event => setTyped(event.target.value)}
      />
      <div className={styles.scroll}>
        {sections.map(({ id, title, rows }) => (
          <fieldset key={id} className={styles.candidates}>
            <legend className={styles.groupTitle}>{title}</legend>
            {rows.map(row => (
              <div key={row.id} className={styles.candidate}>
                <Checkbox
                  size="sm"
                  checked={shown.has(row.id)}
                  onCheckedChange={checked => row.onToggle(checked === true)}
                >
                  <span className={styles.name}>
                    {row.title}
                    {row.type !== undefined && <span className={styles.count}> {row.type}</span>}
                  </span>
                </Checkbox>
              </div>
            ))}
          </fieldset>
        ))}
        {sections.length === 0 && (
          <span className={styles.note}>{t('catalog.noFilterMatches')}</span>
        )}
      </div>
      <Button variant="outline" tone="neutral" size="sm" onClick={onReset}>
        {t('catalog.resetFilters')}
      </Button>
      <p className={styles.note}>{t('catalog.shownFiltersStayInThisBrowser')}</p>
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
  const preferences = useFacetPreferences(workspace, entityTypeId);
  const [customizing, setCustomizing] = useState(false);
  const [typed, setTyped] = useState('');
  // Coming back from customizing, the keyboard goes on from the button that led there
  const customizeButton = useRef<HTMLButtonElement>(null);
  const customized = useRef(false);
  useEffect(() => {
    if (customized.current && !customizing) customizeButton.current?.focus();
    customized.current = customizing;
  }, [customizing]);
  const facet = { entityTypeId, filter };
  const change = (next: Partial<CatalogSearch>) =>
    onSearchChange({ ...search, ...next, page: undefined });
  const filters = search.attributes ?? [];
  const attributes = shownFacetAttributes(candidates, preferences.added, filters);
  const allBuiltIns: BuiltInFacet[] = [
    {
      id: 'family',
      section: 'record',
      title: t('common.family'),
      applies: families.length > 1,
      selected: search.families !== undefined,
      defaultOpen: true,
      cleared: { families: undefined },
      body: (
        <Families
          {...facet}
          families={families}
          chosen={search.families ?? []}
          onChoose={chosenFamilies => change({ families: chosenFamilies })}
        />
      )
    },
    {
      id: 'catalog',
      section: 'record',
      title: t('common.catalog'),
      applies: catalogs.length > 0,
      selected: search.catalog !== undefined,
      defaultOpen: search.catalog !== undefined,
      cleared: { catalog: undefined },
      body: (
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
      )
    },
    {
      id: 'category',
      section: 'record',
      title: t('catalog.category'),
      applies: true,
      selected: search.categories !== undefined,
      defaultOpen: true,
      cleared: { categories: undefined },
      body: (
        <Categories
          {...facet}
          chosen={search.categories ?? []}
          onChoose={chosenCategories => change({ categories: chosenCategories })}
        />
      )
    },
    {
      id: 'completeness',
      section: 'quality',
      title: t('common.completeness'),
      applies: scorings.length > 0,
      selected: scoring !== undefined,
      defaultOpen: scoring !== undefined,
      cleared: {
        completenessChannel: undefined,
        completenessLocale: undefined,
        incomplete: undefined
      },
      body: <Completeness scorings={scorings} scoring={scoring} search={search} onChange={change} />
    },
    {
      id: 'signals',
      section: 'quality',
      title: t('signals.filter'),
      applies: channels.length > 0,
      selected: search.signalChannel !== undefined,
      defaultOpen: search.signalChannel !== undefined,
      cleared: NO_SIGNAL,
      body: <SignalFilter channels={channels} search={search} onChange={change} />
    },
    {
      id: 'translation',
      section: 'quality',
      title: t('catalog.translation'),
      applies: locales.length > 0,
      selected: search.outdated !== undefined,
      defaultOpen: search.outdated !== undefined,
      cleared: { outdated: undefined },
      body: (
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
      )
    }
  ];
  const builtIns = allBuiltIns.filter(({ applies }) => applies);
  const shownBuiltIns = shownBuiltInFacets(builtIns, preferences.hidden);

  // A facet that is taken away no longer narrows the list
  const toggleBuiltIn = (one: BuiltInFacet, shown: boolean) => {
    if (!shown && one.selected) change(one.cleared);
    preferences.showBuiltIn(one.id, shown);
  };
  const toggleAttribute = (attribute: Attribute, shown: boolean) => {
    if (!shown && filters.some(one => one.attribute_id === attribute.id))
      change({ attributes: withAttributeFilter(filters, attribute.id, {}) });
    preferences.showAttribute(attribute.id, shown);
  };

  if (customizing) {
    return (
      <CustomizeFacets
        builtIns={builtIns}
        candidates={candidates}
        shown={new Set([...shownBuiltIns, ...attributes].map(({ id }) => id))}
        onToggleBuiltIn={toggleBuiltIn}
        onToggleAttribute={toggleAttribute}
        onReset={preferences.reset}
        onBack={() => setCustomizing(false)}
      />
    );
  }

  const needle = typed.trim().toLowerCase();
  const found = (title: string) => needle === '' || title.toLowerCase().includes(needle);
  const builtInFacets = (section: BuiltInFacet['section']) =>
    shownBuiltIns
      .filter(one => one.section === section && found(one.title))
      .map(one => (
        <Facet
          key={one.id}
          title={one.title}
          defaultOpen={one.defaultOpen}
          forceOpen={needle !== ''}
          selected={one.selected}
          onClear={() => change(one.cleared)}
          onRemove={() => toggleBuiltIn(one, false)}
        >
          {one.body}
        </Facet>
      ));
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
          onRemove={() => toggleAttribute(attribute, false)}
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
    { title: t('catalog.facetsRecord'), facets: builtInFacets('record') },
    { title: t('catalog.facetsQuality'), facets: builtInFacets('quality') },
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
          <span className={styles.note}>
            {needle === '' ? t('catalog.noFiltersShown') : t('catalog.noFilterMatches')}
          </span>
        )}
      </div>
      <Button
        ref={customizeButton}
        variant="outline"
        tone="neutral"
        size="sm"
        onClick={() => setCustomizing(true)}
      >
        {t('catalog.customizeFilters')}
      </Button>
    </section>
  );
};
