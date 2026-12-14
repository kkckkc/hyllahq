import { statusLabel } from './statusLabel';
import { format, t } from '../i18n/i18n';
import {
  type AttributeFilter,
  type EntityStatus,
  entityStatuses,
  isSearchable,
  MIN_SEARCH_LENGTH
} from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { useAccess, useCanSomewhere } from '../auth/workspaceAccess';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../channels/channelQueries';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import styles from './CatalogPage.module.css';
import { BulkActionDialog } from './bulk/BulkActionDialog';
import { selectedText } from './bulk/bulkText';
import { selectionOf, useRecordSelection } from './bulk/recordSelection';
import { filterOf } from './searchFilter';
import { attributesQuery } from '../attributes/attributeQueries';
import { ColumnChooser } from './ColumnChooser';
import { FacetPanel, facetLabel, isFacetAttribute, measureOf } from './FacetPanel';
import { fromBaseAmount, withAttributeFilter } from './facetFilters';
import { PAGE_SIZE, entityFacetQuery, entitySearchQuery } from './entitySearchQueries';
import { savedViewsQuery } from './views/savedViewQueries';
import { SavedViewsPanel } from './views/SavedViewsPanel';
import { ViewBar } from './views/ViewBar';
import { viewSearch } from './views/viewState';
import { relativeTime } from './relativeTime';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export type CatalogSearch = {
  q?: string;
  status?: EntityStatus;
  /** A family id: only records of that family */
  family?: string;
  /** A catalog code: only records in that catalog */
  catalog?: string;
  /** A category id: only records in it or below it */
  category?: string;
  /** A channel code: only records in its assortment, filtered on its values */
  channel?: string;
  /** The locale attribute filters read */
  locale?: string;
  /** Filters on attribute values */
  attributes?: AttributeFilter[];
  /** A locale code: only records with an outdated translation into it */
  outdated?: string;
  /** With the locale ('' for a channel without one): scores the records for the channel */
  completenessChannel?: string;
  completenessLocale?: string;
  /** Only records that are not fully complete */
  incomplete?: boolean;
  /** Attribute ids shown as columns; the key attributes when left out */
  columns?: string[];
  /** The id of the saved view that was opened */
  view?: string;
  page?: number;
};

const ALL = 'all';
/** The attribute types whose values have a short text form, as the list shows them. */
const listColumnTypes: readonly string[] = [
  'text',
  'rich_text',
  'date',
  'number',
  'boolean',
  'select',
  'multi_select'
];
const SEARCH_DELAY_MS = 300;

/** The root records of one entity type, paged and searchable. The URL holds the page and filters. */
export const CatalogPage = ({
  entityTypeId,
  search,
  onSearchChange
}: {
  entityTypeId: string;
  search: CatalogSearch;
  onSearchChange: (search: CatalogSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  // Creating a record is for those who may edit in some catalog
  const canEdit = useCanSomewhere('data.edit');
  const navigate = useNavigate();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const q = search.q ?? '';
  const page = search.page ?? 1;
  const access = useAccess();
  const readable = access ? localesAnywhere(access, 'data.view') : 'all';
  // Translations can only be asked about at the locales the user can read
  const locales = useQuery({
    ...localesQuery(workspace),
    select: list =>
      readable === 'all' ? list : list.filter(locale => readable.includes(locale.code))
  });
  const catalogs = useQuery(catalogsQuery(workspace));
  const families = useQuery(familiesQuery(workspace, entityTypeId));
  const channels = useQuery(channelsQuery(workspace));
  const attributes = useQuery(attributesQuery(workspace));
  const views = useQuery(savedViewsQuery(workspace, entityTypeId));
  // Each locale a channel serves is scored on its own; a channel without one is scored as a whole
  const scorings = (channels.data ?? []).flatMap(channel =>
    (channel.locale_codes.length === 0 ? [''] : channel.locale_codes)
      .filter(locale => locale === '' || readable === 'all' || readable.includes(locale))
      .map(locale => ({
        value: `${channel.code}|${locale}`,
        label: locale === '' ? channel.label : `${channel.label} · ${locale}`
      }))
  );
  const scoring =
    search.completenessChannel === undefined
      ? undefined
      : `${search.completenessChannel}|${search.completenessLocale ?? ''}`;
  const filter = filterOf(search);
  const records = useQuery(
    entitySearchQuery(workspace, { entityTypeId, filter, attributeIds: search.columns, page })
  );
  const statusCounts = useQuery(entityFacetQuery(workspace, entityTypeId, filter, 'status'));

  // The box keeps what is typed; the URL, and so the query, follows after a pause
  const [typed, setTyped] = useState(q);
  useEffect(() => setTyped(q), [q]);
  useEffect(() => {
    if (typed === q) return;
    const timer = setTimeout(
      () =>
        onSearchChange({
          ...search,
          q: typed === '' ? undefined : typed,
          page: undefined
        }),
      SEARCH_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [typed, q, search, onSearchChange]);

  // Choosing another filter starts the selection over; paging keeps it
  const selection = useRecordSelection(JSON.stringify([entityTypeId, filter]));
  const [bulkOpen, setBulkOpen] = useState(false);

  if (!entityType) return null;

  const columnChoices = (attributes.data ?? []).filter(
    attribute =>
      !attribute.archived &&
      listColumnTypes.includes(attribute.type) &&
      (attribute.scope.kind !== 'entity_type' || attribute.scope.id === entityTypeId)
  );
  const shownColumns = (records.data?.columns ?? []).map(column => column.attribute_id);
  const toggleColumn = (id: string) => {
    const shown = search.columns ?? shownColumns;
    onSearchChange({
      ...search,
      columns: shown.includes(id) ? shown.filter(other => other !== id) : [...shown, id]
    });
  };

  const facetAttributes = (attributes.data ?? []).filter(
    attribute =>
      !attribute.archived &&
      isFacetAttribute(attribute) &&
      (attribute.scope.kind !== 'entity_type' || attribute.scope.id === entityTypeId)
  );
  // Picking a channel also scores the records for it, in the first of its locales that is readable
  const chooseChannel = (code: string | undefined) => {
    const scored = scorings.find(option => option.value.startsWith(`${code}|`));
    const [channel, locale] = scored?.value.split('|') ?? [];
    onSearchChange({
      ...search,
      channel: code,
      ...(channel === undefined
        ? {}
        : { completenessChannel: channel, completenessLocale: locale ?? '' }),
      page: undefined
    });
  };
  const chips = [
    ...(search.family === undefined
      ? []
      : [
          {
            key: 'family',
            label: t('catalog.familyFilter', {
              family: families.data?.find(one => one.id === search.family)?.label ?? '…'
            }),
            next: { family: undefined }
          }
        ]),
    ...(search.category === undefined
      ? []
      : [{ key: 'category', label: t('catalog.category'), next: { category: undefined } }]),
    ...(search.attributes ?? []).map(filter => {
      const attribute = attributes.data?.find(one => one.id === filter.attribute_id);
      const measure = attribute && measureOf(attribute);
      const bounds = [
        filter.min === undefined
          ? ''
          : t('catalog.rangeFrom', { min: fromBaseAmount(filter.min, measure) }),
        filter.max === undefined
          ? ''
          : t('catalog.rangeTo', { max: fromBaseAmount(filter.max, measure) })
      ];
      const text = filter.values
        ? filter.values.map(value => (attribute ? facetLabel(attribute, value) : value)).join(', ')
        : [...bounds, measure?.unit ?? ''].filter(Boolean).join(' ');
      return {
        key: filter.attribute_id,
        label: `${attribute?.label ?? '…'}: ${text}`,
        next: {
          attributes: withAttributeFilter(search.attributes ?? [], filter.attribute_id, {})
        }
      };
    })
  ];

  const view = views.data?.find(candidate => candidate.id === search.view);
  const total = records.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const pageIds = records.data?.items.map(item => item.entity.id) ?? [];
  const onPage = pageIds.filter(selection.has).length;
  const selectedCount = selection.all ? total : selection.ids.size;

  return (
    <div className={styles.screen}>
      <div className={styles.bar}>
        <Input
          className={styles.search}
          type="search"
          aria-label={t('catalog.searchRecords')}
          placeholder={t('catalog.searchNameIdentifierOrAny')}
          value={typed}
          onChange={event => setTyped(event.target.value)}
        />
        {typed !== '' && !isSearchable(typed) && (
          <span className={styles.muted} role="status">
            {t('catalog.typeAtLeastCharactersTo', { MIN_SEARCH_LENGTH })}
          </span>
        )}
      </div>
      <div className={styles.columns}>
        <div className={styles.side}>
          <SavedViewsPanel
            views={views.data ?? []}
            current={search.view}
            onOpen={opened => onSearchChange(viewSearch(opened))}
            onClear={() => onSearchChange({})}
          />
          <FacetPanel
            // Another record type has other facets, so what was open is forgotten
            key={entityTypeId}
            entityTypeId={entityTypeId}
            filter={filter}
            search={search}
            onSearchChange={onSearchChange}
            families={families.data ?? []}
            attributes={facetAttributes}
          />
        </div>
        <div className={styles.page}>
          <PageHeader
            eyebrow={t('common.catalog')}
            title={entityType.label}
            subtitle={records.data ? t('catalog.records', { count: total }) : undefined}
          >
            {canEdit && (
              <Button
                variant="outline"
                onClick={() =>
                  void navigate({
                    to: '/$workspace/catalog/$entityTypeId/grid',
                    params: { workspace, entityTypeId },
                    search
                  })
                }
              >
                {view ? t('catalog.openInBulkEdit', { total }) : t('catalog.bulkEdit')}
              </Button>
            )}
            {canEdit && (
              <Button
                onClick={() =>
                  void navigate({
                    to: '/$workspace/catalog/$entityTypeId/new',
                    params: { workspace, entityTypeId }
                  })
                }
              >
                {t('catalog.newRecord')}
              </Button>
            )}
          </PageHeader>
          {search.view !== undefined && views.data && !view && (
            <p role="alert">{t('catalog.thisViewIsNoLonger')}</p>
          )}
          <ViewBar
            entityTypeId={entityTypeId}
            view={view}
            search={search}
            onSearchChange={onSearchChange}
          />
          <div className={styles.filters}>
            <div role="tablist" aria-label={t('common.status')} className={styles.tabs}>
              {[ALL, ...entityStatuses].map(status => (
                <button
                  key={status}
                  type="button"
                  role="tab"
                  aria-selected={(search.status ?? ALL) === status}
                  className={styles.tab}
                  onClick={() =>
                    onSearchChange({
                      ...search,
                      status: status === ALL ? undefined : (status as EntityStatus),
                      page: undefined
                    })
                  }
                >
                  {status === ALL ? t('common.all') : statusLabel(status as EntityStatus)}
                  {status !== ALL && statusCounts.data && (
                    <span className={styles.muted}>
                      {' '}
                      {statusCounts.data.find(one => one.value === status)?.count ?? 0}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {catalogs.data && catalogs.data.length > 0 && (
              <Select
                items={[
                  { value: ALL, label: t('catalog.anyCatalog') },
                  ...catalogs.data.map(catalog => ({
                    value: catalog.code,
                    label: catalog.label
                  }))
                ]}
                value={search.catalog ?? ALL}
                onValueChange={value =>
                  onSearchChange({
                    ...search,
                    catalog: value === ALL ? undefined : String(value),
                    page: undefined
                  })
                }
              >
                <SelectTrigger aria-label={t('common.catalog')} size="sm" />
                <SelectContent>
                  <SelectItem value={ALL}>{t('catalog.anyCatalog')}</SelectItem>
                  {catalogs.data.map(catalog => (
                    <SelectItem key={catalog.code} value={catalog.code}>
                      {catalog.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {channels.data && channels.data.length > 0 && (
              <Select
                items={[
                  { value: ALL, label: t('catalog.anyChannel') },
                  ...channels.data.map(channel => ({ value: channel.code, label: channel.label }))
                ]}
                value={search.channel ?? ALL}
                onValueChange={value => chooseChannel(value === ALL ? undefined : String(value))}
              >
                <SelectTrigger aria-label={t('common.channel')} size="sm" />
                <SelectContent>
                  <SelectItem value={ALL}>{t('catalog.anyChannel')}</SelectItem>
                  {channels.data.map(channel => (
                    <SelectItem key={channel.code} value={channel.code}>
                      {channel.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {locales.data && locales.data.length > 0 && (
              <Select
                items={[
                  { value: ALL, label: t('catalog.valuesInAnyLocale') },
                  ...locales.data.map(locale => ({
                    value: locale.code,
                    label: t('catalog.valuesIn', { locale: locale.label })
                  }))
                ]}
                value={search.locale ?? ALL}
                onValueChange={value =>
                  onSearchChange({
                    ...search,
                    locale: value === ALL ? undefined : String(value),
                    page: undefined
                  })
                }
              >
                <SelectTrigger aria-label={t('catalog.localeOfValues')} size="sm" />
                <SelectContent>
                  <SelectItem value={ALL}>{t('catalog.valuesInAnyLocale')}</SelectItem>
                  {locales.data.map(locale => (
                    <SelectItem key={locale.code} value={locale.code}>
                      {t('catalog.valuesIn', { locale: locale.label })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {locales.data && locales.data.length > 0 && (
              <Select
                items={[
                  { value: ALL, label: t('catalog.anyTranslationState') },
                  ...locales.data.map(locale => ({
                    value: locale.code,
                    label: t('catalog.outdatedIn', { locale: locale.label })
                  }))
                ]}
                value={search.outdated ?? ALL}
                onValueChange={value =>
                  onSearchChange({
                    ...search,
                    outdated: value === ALL ? undefined : String(value),
                    page: undefined
                  })
                }
              >
                <SelectTrigger aria-label={t('catalog.outdatedTranslations')} size="sm" />
                <SelectContent>
                  <SelectItem value={ALL}>{t('catalog.anyTranslationState')}</SelectItem>
                  {locales.data.map(locale => (
                    <SelectItem key={locale.code} value={locale.code}>
                      {t('catalog.outdatedIn', { locale: locale.label })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {scorings.length > 0 && (
              <Select
                items={[{ value: ALL, label: t('common.completeness') }, ...scorings]}
                value={scoring ?? ALL}
                onValueChange={value => {
                  const [channel, locale] = String(value).split('|');
                  onSearchChange({
                    ...search,
                    completenessChannel: value === ALL ? undefined : channel,
                    completenessLocale: value === ALL ? undefined : (locale ?? ''),
                    incomplete: value === ALL ? undefined : search.incomplete,
                    page: undefined
                  });
                }}
              >
                <SelectTrigger aria-label={t('catalog.completenessFor')} size="sm" />
                <SelectContent>
                  <SelectItem value={ALL}>{t('common.completeness')}</SelectItem>
                  {scorings.map(option => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {scoring !== undefined && (
              <Button
                variant={search.incomplete ? 'solid' : 'ghost'}
                tone="neutral"
                size="sm"
                aria-pressed={search.incomplete === true}
                onClick={() =>
                  onSearchChange({
                    ...search,
                    incomplete: search.incomplete ? undefined : true,
                    page: undefined
                  })
                }
              >
                {t('catalog.incompleteOnly')}
              </Button>
            )}
            <ColumnChooser
              attributes={columnChoices}
              visible={search.columns ?? shownColumns}
              onToggle={toggleColumn}
            />
          </div>
          {chips.length > 0 && (
            <div className={styles.chips}>
              {chips.map(chip => (
                <Button
                  key={chip.key}
                  variant="outline"
                  tone="neutral"
                  size="sm"
                  aria-label={t('catalog.removeFilter', { chip: chip.label })}
                  onClick={() => onSearchChange({ ...search, ...chip.next, page: undefined })}
                >
                  {chip.label} ×
                </Button>
              ))}
            </div>
          )}
          {records.error && <p role="alert">{errorMessage(records.error)}</p>}
          {records.data && (
            <>
              {canEdit && selectedCount > 0 && (
                <div className={styles.selection} role="status">
                  <span>{t('catalog.selected', { total: format().number(selectedCount) })}</span>
                  {!selection.all && total > selection.ids.size && (
                    <Button variant="ghost" size="sm" onClick={selection.selectAll}>
                      {t('catalog.selectAllMatching', { total: format().number(total) })}
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setBulkOpen(true)}>
                    {t('catalog.bulkAction')}
                  </Button>
                  <Button variant="ghost" tone="neutral" size="sm" onClick={selection.clear}>
                    {t('catalog.clear')}
                  </Button>
                </div>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    {canEdit && (
                      <TableHead>
                        <Checkbox
                          aria-label={t('common.selectAllOnThisPage')}
                          checked={pageIds.length > 0 && onPage === pageIds.length}
                          indeterminate={onPage > 0 && onPage < pageIds.length}
                          onCheckedChange={checked => selection.set(pageIds, checked === true)}
                        />
                      </TableHead>
                    )}
                    <TableHead>{t('common.record')}</TableHead>
                    <TableHead>{t('common.family')}</TableHead>
                    {records.data.columns.map(column => (
                      <TableHead key={column.attribute_id}>{column.label}</TableHead>
                    ))}
                    {scoring !== undefined && <TableHead>{t('common.completeness')}</TableHead>}
                    <TableHead>{t('common.status')}</TableHead>
                    <TableHead align="end">{t('common.updated')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {records.data.items.map(
                    ({ entity, title, family_label, values, completeness }) => (
                      <TableRow key={entity.id}>
                        {canEdit && (
                          <TableCell>
                            <Checkbox
                              aria-label={t('catalog.select', { title })}
                              checked={selection.has(entity.id)}
                              onCheckedChange={checked =>
                                // Unticking one of all matching leaves the rest of the page
                                selection.all
                                  ? selection.only(pageIds.filter(id => id !== entity.id))
                                  : selection.set([entity.id], checked === true)
                              }
                            />
                          </TableCell>
                        )}
                        <TableCell>
                          <Link
                            to="/$workspace/catalog/$entityTypeId/$entityId"
                            params={{
                              workspace,
                              entityTypeId,
                              entityId: entity.id
                            }}
                            className={styles.recordTitle}
                          >
                            {title}
                          </Link>
                          <span className={styles.mono}>{entity.id}</span>
                        </TableCell>
                        <TableCell>{family_label}</TableCell>
                        {records.data.columns.map(column => (
                          <TableCell key={column.attribute_id}>
                            {values[column.attribute_id] ?? <span className={styles.muted}>-</span>}
                          </TableCell>
                        ))}
                        {scoring !== undefined && (
                          <TableCell>
                            {completeness === undefined ? '-' : format().percent(completeness)}
                          </TableCell>
                        )}
                        <TableCell>
                          <span className={styles.status}>
                            <span
                              className={styles.dot}
                              data-status={entity.status}
                              aria-hidden="true"
                            />
                            {statusLabel(entity.status)}
                          </span>
                        </TableCell>
                        <TableCell align="end" className={styles.muted}>
                          {relativeTime(entity.updated_at)}
                        </TableCell>
                      </TableRow>
                    )
                  )}
                </TableBody>
              </Table>
              {total === 0 && (
                <p className={styles.muted}>
                  {Object.keys(filter).length === 0
                    ? t('catalog.thereAreNoRecordsOf')
                    : t('catalog.noRecordsMatch')}
                </p>
              )}
              <div className={styles.pager}>
                <span className={styles.muted}>{t('common.of', { first, last, total })}</span>
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => goTo(page - 1)}
                >
                  {t('common.previous')}
                </Button>
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  disabled={last >= total}
                  onClick={() => goTo(page + 1)}
                >
                  {t('common.next')}
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
      {bulkOpen && (
        <BulkActionDialog
          entityTypeId={entityTypeId}
          selection={selectionOf(entityTypeId, selection, filter)}
          selectionLabel={selectedText(selectedCount)}
          onClose={() => setBulkOpen(false)}
        />
      )}
    </div>
  );
};
