import type { TaskSelectionInput } from '@hyllahq/api-types/tasksContract';
import { TaskAssignmentDialog } from '../tasks/TaskAssignmentDialog';
import { statusLabel } from './statusLabel';
import { format, t } from '../i18n/i18n';
import { archivedFilters } from '@hyllahq/api-types/archiveContract';
import {
  type EntityStatus,
  entityStatuses,
  isSearchable,
  MIN_SEARCH_LENGTH
} from '@hyllahq/api-types/recordBasics';
import { channelOf, type RecordFilter } from '@hyllahq/api-types/recordFilter';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  ChevronDownIcon,
  CloseIcon,
  MoreIcon,
  PlusIcon,
  SearchIcon
} from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import { Input } from '@hyllahq/components/Input';
import { SegmentedControl } from '@hyllahq/components/SegmentedControl';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectGroup,
  SelectGroupLabel
} from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/apiClient';
import { ArchiveDialog } from './ArchiveDialog';
import { PolicyDialog } from './ArchivePolicyDialog';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { FiltersButton, FiltersSidebar, useDockableFilters } from '../lib/DockableFilters';
import { errorMessage } from '../attributes/attributeQueries';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { useAccess, useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { CreateReleaseDialog, ReleasesDialog } from '../channels/ReleaseDialogs';
import { channelsQuery } from '../channels/channelQueries';
import { localesQuery } from '../locales/localeQueries';
import { assetThumbnailUrl } from '../assets/assetFiles';
import { PageHeader } from '../routes/PageHeader';
import styles from './CatalogPage.module.css';
import { BulkActionDialog } from './bulk/BulkActionDialog';
import { channelGroups, channelName, channelScope } from './contentScope';
import { useCanGenerateContent } from '../ai/contentGeneration';
import { GenerateContentDialog } from '../ai/GenerateContentDialog';
import { aiStatusQuery } from '../ai/aiQueries';
import { ClassifyManyDialog } from '../ai/ClassifyManyDialog';
import { ExtractDialog } from '../ai/ExtractDialog';
import { PublishToWorkspaceDialog } from '../workspacePublications/PublishToWorkspaceDialog';
import { selectedText } from './bulk/bulkText';
import { selectionOf, useRecordSelection } from './bulk/recordSelection';
import { formatSignal, kindLabel, signalChipLabel } from './signalFormat';
import { NO_SIGNAL } from './signalSearch';
import { rememberListFilter } from './lastListFilter';
import type { CatalogSearch } from './catalogSearch';
import { FilterEditor } from './FilterEditor';
import { shortcutsOf, withShortcut } from './filterShortcuts';
import {
  backToPanel,
  editorSearchOf,
  recordSearchOf,
  requestOf,
  shownSearch
} from './searchFilter';
import { useFilterDraft } from './useFilterDraft';
import { conditionWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { shownIdentifier } from './shownIdentifier';
import { attributesQuery } from '../attributes/attributeQueries';
import { ColumnChooser } from './ColumnChooser';
import { scoringOptions } from './scoringOptions';
import {
  FacetPanel,
  facetAttributesOf,
  facetLabel,
  measureOf,
  NO_READINESS,
  readinessFor,
  scoringOf
} from './FacetPanel';
import { fromBaseAmount, withAttributeFilter } from './facetFilters';
import { readContentContext, setContentContext } from './contentContextPreferences';
import { facetsDockedKey, readFacetsDocked } from './facetPreferences';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { PAGE_SIZE, entityFacetQuery, entitySearchQuery } from './entitySearchQueries';
import { savedViewsQuery } from './views/savedViewQueries';
import { SavedViewsPanel } from './views/SavedViewsPanel';
import { ViewBar } from './views/ViewBar';
import { differsFromView, matchesView } from './views/viewState';
import { viewSearch } from './views/viewState';
import { relativeTime } from './relativeTime';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const ALL = 'all';

/** The small thumbnail of a record's main image; a blank tile when it has none or cannot be loaded. */
const MainImage = ({ image }: { image?: { asset_id: string; updated_at: string } }) => {
  const workspace = useWorkspaceId();
  const src = image
    ? `${assetThumbnailUrl(workspace, image.asset_id)}?v=${encodeURIComponent(image.updated_at)}`
    : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return src === null || failedSrc === src ? (
    <span className={styles.thumbnail} aria-hidden="true" />
  ) : (
    <img
      className={styles.thumbnail}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailedSrc(src)}
    />
  );
};

/** How complete a record is, for the colour of its bar. */
const completenessLevel = (percent: number) =>
  percent >= 100 ? 'complete' : percent >= 80 ? 'good' : percent >= 50 ? 'partial' : 'low';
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
const NO_FILTER: RecordFilter = { match: 'all', conditions: [] };

/** The root records of one entity type, paged and searchable. The URL holds the page and filters. */
export const CatalogPage = ({
  entityTypeId,
  search: given,
  onSearchChange
}: {
  entityTypeId: string;
  search: CatalogSearch;
  onSearchChange: (search: CatalogSearch) => void;
}) => {
  const search = useMemo(() => shownSearch(given), [given]);
  const filter = useMemo(() => recordSearchOf(search).record_filter, [search]);
  // The conditions are edited one by one, instead of in the filter panel
  const editing = search.filter !== undefined;
  // What the controls above the list show; null for one that cannot show its conditions
  const shortcuts = editing
    ? shortcutsOf(filter)
    : {
        text: { value: search.q },
        status: { value: search.status },
        channel: { value: search.channel }
      };
  const status = shortcuts.status?.value;
  const channel = shortcuts.channel?.value;
  const workspace = useWorkspaceId();
  // Creating a record is for those who may edit in some catalog
  const canEdit = useCanSomewhere('data.edit');
  const canManageChannels = useCan('schema.edit');
  const canReadWorkspace = useCan('data.view');
  const canManageMembers = useCan('members.manage');
  const canRelease = canManageChannels && canReadWorkspace;
  const canSelect = canEdit || canRelease;
  const navigate = useNavigate();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const q = shortcuts.text?.value ?? '';
  const searches = shortcuts.text !== null;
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
  const scorings = scoringOptions(channels.data ?? [], readable);
  const scoring =
    search.completenessChannel === undefined
      ? undefined
      : `${search.completenessChannel}|${search.completenessLocale ?? ''}`;
  // The filters of a new smart category can be copied from the list
  useEffect(
    () => rememberListFilter(workspace, { entityTypeId, record_filter: filter }),
    [workspace, entityTypeId, filter]
  );
  // A listing status has no number to show or sort by
  const signalKind =
    search.signalChannel !== undefined &&
    search.signalKind !== undefined &&
    search.signalKind !== 'listing_status'
      ? search.signalKind
      : undefined;
  const request = requestOf(search);
  const records = useQuery(
    entitySearchQuery(workspace, {
      entityTypeId,
      filter: request,
      attributeIds: search.columns,
      page
    })
  );
  const trees = useQuery({
    ...categoryTreesQuery(workspace),
    enabled: search.uncategorized !== undefined
  });
  const statusCounts = useQuery({
    ...entityFacetQuery(workspace, entityTypeId, request, 'status'),
    enabled: shortcuts.status !== null
  });
  const archiveInfo = useQuery({
    queryKey: ['archived', workspace, entityTypeId, 'counts'],
    queryFn: () =>
      api.archive.list({ workspace, entity_type_id: entityTypeId, filter: 'all', limit: 1 }),
    enabled: status === 'archived'
  });
  // Chips name the records a reference filter holds, which the facet knows the titles of
  const referenceFilters = (search.attributes ?? []).filter(
    one =>
      attributes.data?.find(attribute => attribute.id === one.attribute_id)?.type ===
      'entity_reference'
  );
  const referenceLabels = useQueries({
    queries: referenceFilters.map(one =>
      entityFacetQuery(workspace, entityTypeId, request, one.attribute_id)
    ),
    combine: results =>
      new Map(
        results.flatMap((result, index) =>
          (result.data ?? []).flatMap(({ value, label }) =>
            label === undefined
              ? []
              : [[`${referenceFilters[index]!.attribute_id}:${value}`, label] as const]
          )
        )
      )
  });

  // The box keeps what is typed; the URL, and so the query, follows after a pause
  const [typed, setTyped] = useState(q);
  useEffect(() => setTyped(q), [q]);
  useEffect(() => {
    if (typed === q || !searches) return;
    // A condition holds no text too short to search for, so until then the last one stays
    if (editing && typed !== '' && !isSearchable(typed)) return;
    const timer = setTimeout(
      () =>
        onSearchChange({
          ...search,
          ...(editing
            ? {
                filter: withShortcut(
                  filter,
                  'text',
                  typed === '' ? undefined : { field: 'text', text: typed }
                )
              }
            : { q: typed === '' ? undefined : typed }),
          page: undefined
        }),
      SEARCH_DELAY_MS
    );
    return () => clearTimeout(timer);
  }, [typed, q, searches, search, filter, editing, onSearchChange]);

  const edited = useFilterDraft(filter, {
    of: entityTypeId,
    active: editing,
    attributes: attributes.data ?? [],
    onApply: next => onSearchChange({ ...search, filter: next, page: undefined })
  });
  const switched = useRef(false);
  const names = useCriteriaNames({
    entity_type_id: entityTypeId,
    record_filter: editing ? filter : NO_FILTER
  });

  // Choosing another filter starts the selection over; paging keeps it
  const selection = useRecordSelection(JSON.stringify([entityTypeId, filter, search.archive]));
  const [publishOpen, setPublishOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [classifyOpen, setClassifyOpen] = useState(false);
  const [extractOpen, setExtractOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const providers = useQuery(aiStatusQuery(workspace)).data?.providers ?? [];
  const canGenerate = useCanGenerateContent();
  const canClassify = providers.some(provider => provider.classifies);
  const [taskSelection, setTaskSelection] = useState<TaskSelectionInput>();
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [initialRelease, setInitialRelease] = useState<string>();
  const [initialRecurring, setInitialRecurring] = useState(false);
  const [releaseChannel, setReleaseChannel] = useState<Channel | null>(null);
  const [savingView, setSavingView] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [deleting, setDeleting] = useState<{ id: string; title: string; archived: boolean } | null>(
    null
  );
  const queryClient = useQueryClient();
  const refreshRecords = async () => {
    await queryClient.invalidateQueries({ queryKey: ['entities'] });
    await queryClient.invalidateQueries({ queryKey: ['archived', workspace] });
  };
  const remove = useMutation({
    mutationFn: (id: string) => api.entities.delete({ workspace, id }),
    onSuccess: async () => {
      await refreshRecords();
      setDeleting(null);
    }
  });
  const [archiving, setArchiving] = useState<{ id: string; title: string } | null>(null);
  const changeStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: EntityStatus }) =>
      api.entities.update({ workspace, id, status }),
    onSuccess: refreshRecords
  });
  const filters = useDockableFilters(facetsDockedKey(workspace, entityTypeId), readFacetsDocked);

  const scoredIn = (channel: string, locale: string): Partial<CatalogSearch> =>
    scorings.some(option => option.value === `${channel}|${locale}`)
      ? { completenessChannel: channel, completenessLocale: locale }
      : {};

  const scoredFor = (base: CatalogSearch, code: string | undefined): Partial<CatalogSearch> =>
    code === undefined
      ? {
          completenessChannel: undefined,
          completenessLocale: undefined,
          incomplete: undefined,
          completenessMin: undefined
        }
      : scoringOf(scorings, code, base.locale);

  const withChannel = (base: CatalogSearch, code: string | undefined): CatalogSearch => {
    // Completeness, readiness and signals are those of the channel in the header, so they follow it
    const signal =
      base.signalKind === undefined
        ? {}
        : code === undefined
          ? NO_SIGNAL
          : { signalChannel: code, signalLocale: undefined };
    return {
      ...base,
      channel: code,
      ...scoredFor(base, code),
      ...readinessFor(scorings, base.readiness, code, base.locale),
      ...signal,
      page: undefined
    };
  };
  // The channel and locale picked on any screen are the ones a list starts with; later picks, also
  // those that clear them, are remembered
  const restoredFor = useRef<string | null>(null);
  const channelParam = search.channel;
  const localeParam = search.locale;
  const latest = useRef({ search, onSearchChange, withChannel });
  latest.current = { search, onSearchChange, withChannel };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the picks change, reading the rest as of then
  useEffect(() => {
    const { search, onSearchChange, withChannel } = latest.current;
    if (!channels.data || !locales.data) return;
    const starts = restoredFor.current !== entityTypeId;
    restoredFor.current = entityTypeId;
    if (search.filter !== undefined) {
      // Conditions say themselves which channel they are about, so none is added or remembered
      if (!starts) setContentContext({ locale: search.locale });
      return;
    }
    if (starts) {
      const remembered = readContentContext();
      const channel =
        search.channel === undefined &&
        channels.data.some(candidate => candidate.code === remembered.channel)
          ? remembered.channel
          : undefined;
      const locale =
        search.locale === undefined &&
        locales.data.some(candidate => candidate.code === remembered.locale)
          ? remembered.locale
          : undefined;
      if (channel !== undefined || locale !== undefined) {
        const base = channel === undefined ? search : withChannel(search, channel);
        onSearchChange({ ...base, ...(locale === undefined ? {} : { locale }) });
        return;
      }
    }
    setContentContext({ channel: search.channel, locale: search.locale });
  }, [entityTypeId, channelParam, localeParam, channels.data, locales.data]);
  if (!entityType) return null;

  const columnChoices = (attributes.data ?? []).filter(
    attribute =>
      !attribute.archived &&
      !entityType.hidden_attribute_ids.includes(attribute.id) &&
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

  const facetCandidates = facetAttributesOf(
    attributes.data ?? [],
    entityType,
    families.data ?? [],
    search.families
  );
  // Picking a channel also scores the records for it, in the first of its locales that is readable
  const chooseChannel = (code: string | undefined) =>
    onSearchChange(
      editing
        ? {
            ...search,
            ...scoredFor(search, code),
            filter: withShortcut(
              filter,
              'channel',
              code === undefined ? undefined : { field: 'channel', channel: code }
            ),
            page: undefined
          }
        : withChannel(search, code)
    );
  const chips: { key: string; label: string; next: Partial<CatalogSearch> }[] = [
    ...(editing
      ? filter.conditions.map((condition, index) => ({
          key: `condition:${index}`,
          label: conditionWords(condition, names, channelOf(filter)),
          next: {
            filter: { ...filter, conditions: filter.conditions.toSpliced(index, 1) }
          }
        }))
      : []),
    ...(search.families === undefined
      ? []
      : [
          {
            key: 'family',
            label: t('catalog.familyFilter', {
              family: format().list(
                search.families.map(id => families.data?.find(one => one.id === id)?.label ?? '…')
              )
            }),
            next: { families: undefined }
          }
        ]),
    ...(search.catalog === undefined
      ? []
      : [
          {
            key: 'catalog',
            label: `${t('common.catalog')}: ${catalogs.data?.find(one => one.code === search.catalog)?.label ?? '…'}`,
            next: { catalog: undefined }
          }
        ]),
    ...(search.categories === undefined
      ? []
      : [{ key: 'category', label: t('catalog.category'), next: { categories: undefined } }]),
    ...(search.uncategorized === undefined
      ? []
      : [
          {
            key: 'uncategorized',
            label: t('catalog.uncategorizedIn', {
              tree: trees.data?.find(one => one.code === search.uncategorized)?.label ?? '…'
            }),
            next: { uncategorized: undefined }
          }
        ]),
    ...(search.readiness === undefined
      ? []
      : [
          {
            key: 'readiness',
            label: `${search.readiness === 'ready' ? t('catalog.readyRecords') : t('catalog.notReadyRecords')}: ${[
              channels.data?.find(one => one.code === search.readinessChannel)?.label ?? '…',
              search.readinessLocale
            ]
              .filter(Boolean)
              .join(' · ')}`,
            next: NO_READINESS
          }
        ]),
    ...(search.signalChannel === undefined || search.signalKind === undefined
      ? []
      : [
          {
            key: 'signal',
            label: signalChipLabel(
              search,
              channels.data?.find(one => one.code === search.signalChannel)?.label ?? '…'
            ),
            next: NO_SIGNAL
          }
        ]),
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
        ? filter.values
            .map(
              value =>
                referenceLabels.get(`${filter.attribute_id}:${value}`) ??
                (attribute ? facetLabel(attribute, value) : value)
            )
            .join(', ')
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

  const chooseStatus = (next: EntityStatus | undefined) =>
    onSearchChange({
      ...search,
      ...(editing
        ? {
            filter: withShortcut(
              filter,
              'status',
              next === undefined ? undefined : { field: 'status', op: 'any_of', values: [next] }
            )
          }
        : { status: next }),
      archive: undefined,
      page: undefined
    });

  const clearAll = () =>
    onSearchChange({
      ...search,
      ...(editing ? { filter: NO_FILTER, archive: undefined } : {}),
      view: undefined,
      families: undefined,
      categories: undefined,
      uncategorized: undefined,
      catalog: undefined,
      attributes: undefined,
      outdated: undefined,
      completenessChannel: undefined,
      completenessLocale: undefined,
      incomplete: undefined,
      completenessMin: undefined,
      ...NO_READINESS,
      ...NO_SIGNAL,
      page: undefined
    });

  const view = views.data?.find(candidate => candidate.id === search.view);
  const total = records.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const pageIds = records.data?.items.map(item => item.entity.id) ?? [];
  const onPage = pageIds.filter(selection.has).length;
  const selectedCount = selection.all ? total : selection.ids.size;

  const canExtract = canEdit && providers.some(provider => provider.extracts);
  const aiActions = canEdit && (canGenerate || canExtract || canClassify);

  const bulkChannel = channelOf(filter);
  const canSaveView = view === undefined || differsFromView(search, view);

  const canClear =
    chips.length > 0 ||
    scoring !== undefined ||
    search.outdated !== undefined ||
    search.view !== undefined;
  const panel = editing ? backToPanel(search) : null;
  const filterPanels = (
    <>
      <SavedViewsPanel
        entityTypeId={entityTypeId}
        views={views.data ?? []}
        current={search.view}
        onOpen={opened => {
          filters.setPopupOpen(false);
          onSearchChange(viewSearch(opened));
        }}
        onDeleted={deleted => {
          if (deleted.id === search.view) onSearchChange({ ...search, view: undefined });
        }}
      />
      {editing ? (
        <FilterEditor
          key={entityTypeId}
          entityTypeId={entityTypeId}
          draft={edited.draft}
          onChange={edited.change}
          onPanel={panel && (() => onSearchChange(panel))}
          takesFocus={switched}
        />
      ) : (
        <FacetPanel
          // Another record type has other facets, so what was open is forgotten
          key={entityTypeId}
          entityTypeId={entityTypeId}
          canBeCategorized={entityType.can_be_categorized}
          filter={request}
          search={search}
          onSearchChange={onSearchChange}
          families={families.data ?? []}
          candidates={facetCandidates}
          scorings={scorings}
          scoring={scoring}
          channels={channels.data ?? []}
          locales={locales.data ?? []}
          catalogs={catalogs.data ?? []}
          onConditions={() => onSearchChange(editorSearchOf(search))}
          takesFocus={switched}
        />
      )}
    </>
  );

  return (
    <div className={styles.screen}>
      <div className={styles.bar}>
        {!filters.docked && (
          <FiltersButton
            filters={filters}
            count={filter.conditions.length}
            canClear={canClear}
            onClear={clearAll}
          >
            {filterPanels}
          </FiltersButton>
        )}
        {shortcuts.text !== null && (
          <div className={styles.searchField}>
            <span className={styles.searchIcon}>
              <SearchIcon />
            </span>
            <Input
              className={styles.search}
              type="search"
              aria-label={t('catalog.searchRecords')}
              placeholder={t('catalog.searchNameIdentifierOrAny')}
              value={typed}
              onChange={event => setTyped(event.target.value)}
            />
          </div>
        )}
        {shortcuts.text !== null && typed !== '' && !isSearchable(typed) && (
          <span className={styles.muted} role="status">
            {t('catalog.typeAtLeastCharactersTo', { MIN_SEARCH_LENGTH })}
          </span>
        )}
        <div className={styles.values}>
          {shortcuts.channel !== null && channels.data && channels.data.length > 0 && (
            <Select
              items={[
                { value: ALL, label: t('catalog.any') },
                ...channels.data.map(channel => ({
                  value: channel.code,
                  label: channelName(channel, catalogs.data)
                }))
              ]}
              value={channel ?? ALL}
              onValueChange={value => chooseChannel(value === ALL ? undefined : String(value))}
            >
              <SelectTrigger aria-label={t('common.channel')} label={t('common.channel')} />
              <SelectContent>
                <SelectItem value={ALL}>{t('catalog.any')}</SelectItem>
                {channelGroups(catalogs.data ?? [], channels.data).map((group, _index, groups) => (
                  <SelectGroup key={group.catalog?.code ?? ''}>
                    {(group.catalog !== null || groups.length > 1) && (
                      <SelectGroupLabel>
                        {group.catalog?.label ?? t('catalog.globalCatalog')}
                      </SelectGroupLabel>
                    )}
                    {group.channels.map(channel => (
                      <SelectItem
                        key={channel.code}
                        value={channel.code}
                        nested={group.catalog !== null || groups.length > 1}
                      >
                        {channel.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          )}
          {locales.data && locales.data.length > 0 && (
            <Select
              items={[
                { value: ALL, label: t('catalog.any') },
                ...locales.data.map(locale => ({
                  value: locale.code,
                  label: locale.label
                }))
              ]}
              value={search.locale ?? ALL}
              onValueChange={value => {
                const locale = value === ALL ? undefined : String(value);
                onSearchChange({
                  ...search,
                  locale,
                  // The channel in the header is scored in the locale, where it serves it
                  ...(search.completenessChannel === undefined || locale === undefined
                    ? {}
                    : scoredIn(search.completenessChannel, locale)),
                  ...(locale === undefined
                    ? {}
                    : readinessFor(scorings, search.readiness, search.readinessChannel, locale)),
                  page: undefined
                });
              }}
            >
              <SelectTrigger aria-label={t('catalog.localeOfValues')} label={t('common.locale')} />
              <SelectContent>
                <SelectItem value={ALL}>{t('catalog.any')}</SelectItem>
                {locales.data.map(locale => (
                  <SelectItem key={locale.code} value={locale.code}>
                    {locale.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      <div className={styles.columns}>
        {filters.docked && (
          <FiltersSidebar
            filters={filters}
            canClear={canClear}
            onClear={clearAll}
            className={editing ? styles.sideWide : styles.side}
          >
            {filterPanels}
          </FiltersSidebar>
        )}
        <div className={styles.page}>
          <PageHeader
            eyebrow={t('common.records')}
            title={entityType.label}
            subtitle={records.data ? t('catalog.records', { count: total }) : undefined}
          >
            {canEdit && (
              <Button
                onClick={() =>
                  void navigate({
                    to: '/$workspace/catalog/$entityTypeId/new',
                    params: { workspace, entityTypeId }
                  })
                }
              >
                <PlusIcon />
                {t('catalog.newRecord')}
              </Button>
            )}
            <Menu>
              <MenuTrigger
                render={
                  <Button variant="outline" tone="neutral" aria-label={t('common.moreActions')} />
                }
              >
                <MoreIcon />
              </MenuTrigger>
              <MenuContent align="end">
                {canSaveView && (
                  <MenuItem onClick={() => setSavingView(true)}>
                    {view ? t('catalog.saveAsNewView') : t('catalog.saveView')}
                  </MenuItem>
                )}
                {/* Neither can follow the sub-filter of archived records */}
                {canRelease && search.archive === undefined && (
                  <MenuItem onClick={() => setReleaseOpen(true)}>
                    {t('channels.createRelease')}
                  </MenuItem>
                )}
                {canRelease && search.archive === undefined && (
                  <MenuItem onClick={() => setPublishOpen(true)}>
                    {t('workspacePublications.publishToWorkspace')}
                  </MenuItem>
                )}
                {canManageMembers && status === 'archived' && (
                  <MenuItem onClick={() => setPolicyOpen(true)}>{t('archive.policy')}</MenuItem>
                )}
              </MenuContent>
            </Menu>
          </PageHeader>
          {search.view !== undefined && views.data && !view && (
            <p role="alert">{t('catalog.thisViewIsNoLonger')}</p>
          )}
          <ViewBar
            entityTypeId={entityTypeId}
            view={view}
            search={search}
            onSearchChange={onSearchChange}
            saving={savingView}
            onSavingChange={setSavingView}
          />
          <div className={styles.filters}>
            {shortcuts.status !== null && (
              <SegmentedControl
                label={t('common.status')}
                value={status ?? ALL}
                options={[ALL, ...entityStatuses].map(status => ({
                  value: status,
                  label: (
                    <>
                      {status === ALL ? t('common.all') : statusLabel(status as EntityStatus)}
                      {status !== ALL && statusCounts.data && (
                        <span className={styles.muted}>
                          {' '}
                          {statusCounts.data.find(one => one.value === status)?.count ?? 0}
                        </span>
                      )}
                    </>
                  )
                }))}
                onValueChange={value =>
                  chooseStatus(value === ALL ? undefined : (value as EntityStatus))
                }
              />
            )}
            {status === 'archived' && (
              <SegmentedControl
                label={t('archive.filter')}
                value={search.archive ?? 'all'}
                options={archivedFilters.map(item => ({
                  value: item,
                  label: t(`archive.filter_${item}`, { total: archiveInfo.data?.counts[item] ?? 0 })
                }))}
                onValueChange={item =>
                  onSearchChange({
                    ...search,
                    archive: item === 'all' ? undefined : item,
                    page: undefined
                  })
                }
              />
            )}
            <ColumnChooser
              className={styles.columnsButton}
              attributes={columnChoices}
              visible={search.columns ?? shownColumns}
              onToggle={toggleColumn}
            />
          </div>
          {chips.length > 0 && (
            <div className={styles.chips}>
              {filter.match === 'any' && filter.conditions.length > 1 && (
                <span className={styles.muted}>{t('catalog.anyOfConditions')}</span>
              )}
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
              <Button variant="ghost" tone="neutral" size="sm" onClick={clearAll}>
                {t('catalog.clearAll')}
              </Button>
            </div>
          )}
          {(records.error ?? changeStatus.error) && (
            <p role="alert">{errorMessage((records.error ?? changeStatus.error)!)}</p>
          )}
          {records.data && (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    {canSelect && (
                      <TableHead className={styles.selectCell}>
                        <Checkbox
                          aria-label={t('common.selectAllOnThisPage')}
                          checked={pageIds.length > 0 && onPage === pageIds.length}
                          indeterminate={onPage > 0 && onPage < pageIds.length}
                          onCheckedChange={checked => selection.set(pageIds, checked === true)}
                        />
                      </TableHead>
                    )}
                    <TableHead className={styles.imageCell}>
                      <span className={styles.visuallyHidden}>{t('catalog.image')}</span>
                    </TableHead>
                    <TableHead className={styles.recordCell}>{t('common.record')}</TableHead>
                    <TableHead>{t('common.family')}</TableHead>
                    {records.data.columns.map(column => (
                      <TableHead key={column.attribute_id}>{column.label}</TableHead>
                    ))}
                    {scoring !== undefined && <TableHead>{t('common.completeness')}</TableHead>}
                    {signalKind !== undefined && (
                      <TableHead>{t('signals.column', { kind: kindLabel(signalKind) })}</TableHead>
                    )}
                    <TableHead>{t('common.status')}</TableHead>
                    <TableHead align="end">{t('common.updated')}</TableHead>
                    <TableHead className={styles.menuCell}>
                      <span className={styles.visuallyHidden}>{t('common.moreActions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {records.data.items.map(
                    ({
                      entity,
                      title,
                      identifier,
                      family_label,
                      values,
                      completeness,
                      signal,
                      main_image
                    }) => (
                      <TableRow key={entity.id}>
                        {canSelect && (
                          <TableCell className={styles.selectCell}>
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
                        <TableCell className={styles.imageCell}>
                          <MainImage image={main_image} />
                        </TableCell>
                        <TableCell className={styles.recordCell}>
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
                          <span className={styles.mono} title={entity.id}>
                            {shownIdentifier({ id: entity.id, identifier }, title)}
                          </span>
                        </TableCell>
                        <TableCell>{family_label}</TableCell>
                        {records.data.columns.map(column => (
                          <TableCell key={column.attribute_id}>
                            {values[column.attribute_id] ?? <span className={styles.muted}>-</span>}
                          </TableCell>
                        ))}
                        {scoring !== undefined && (
                          <TableCell>
                            {completeness === undefined ? (
                              '-'
                            ) : (
                              <span className={styles.completeness}>
                                <span className={styles.track} aria-hidden="true">
                                  <span
                                    className={styles.fill}
                                    data-level={completenessLevel(completeness)}
                                    style={{ width: `${completeness}%` }}
                                  />
                                </span>
                                {format().percent(completeness)}
                              </span>
                            )}
                          </TableCell>
                        )}
                        {signalKind !== undefined && (
                          <TableCell>
                            {signal === undefined ? '-' : formatSignal(signalKind, signal)}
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
                        <TableCell className={styles.menuCell}>
                          <Menu>
                            <MenuTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  tone="neutral"
                                  aria-label={t('catalog.actionsFor', { title })}
                                />
                              }
                            >
                              <MoreIcon />
                            </MenuTrigger>
                            <MenuContent align="end">
                              <MenuItem
                                onClick={() =>
                                  void navigate({
                                    to: '/$workspace/catalog/$entityTypeId/$entityId',
                                    params: { workspace, entityTypeId, entityId: entity.id }
                                  })
                                }
                              >
                                {t('catalog.openFromList')}
                              </MenuItem>
                              {canEdit && (
                                <>
                                  <MenuSeparator />
                                  {entity.status === 'archived' ? (
                                    <MenuItem
                                      disabled={changeStatus.isPending}
                                      onClick={() =>
                                        changeStatus.mutate({ id: entity.id, status: 'draft' })
                                      }
                                    >
                                      {t('archive.restore')}
                                    </MenuItem>
                                  ) : (
                                    <>
                                      <MenuItem
                                        disabled={changeStatus.isPending}
                                        onClick={() =>
                                          changeStatus.mutate({
                                            id: entity.id,
                                            status: entity.status === 'draft' ? 'active' : 'draft'
                                          })
                                        }
                                      >
                                        {t('catalog.setStatusTo', {
                                          status: statusLabel(
                                            entity.status === 'draft' ? 'active' : 'draft'
                                          )
                                        })}
                                      </MenuItem>
                                      <MenuItem
                                        onClick={() => setArchiving({ id: entity.id, title })}
                                      >
                                        {t('catalog.archiveRecord')}
                                      </MenuItem>
                                    </>
                                  )}
                                  <MenuSeparator />
                                  <MenuItem
                                    tone="danger"
                                    onClick={() => {
                                      remove.reset();
                                      setDeleting({
                                        id: entity.id,
                                        title,
                                        archived: entity.status === 'archived'
                                      });
                                    }}
                                  >
                                    {t('archive.delete')}
                                  </MenuItem>
                                </>
                              )}
                            </MenuContent>
                          </Menu>
                        </TableCell>
                      </TableRow>
                    )
                  )}
                </TableBody>
              </Table>
              {total === 0 && (
                <p className={styles.muted}>
                  {filter.conditions.length === 0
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
              {canSelect && selectedCount > 0 && (
                <section className={styles.selection} aria-label={t('catalog.selectionActions')}>
                  <span role="status">
                    {t('catalog.selected', { total: format().number(selectedCount) })}
                  </span>
                  {!selection.all &&
                    search.archive === undefined &&
                    total > selection.ids.size &&
                    pageIds.length > 0 &&
                    onPage === pageIds.length && (
                      <button
                        type="button"
                        className={styles.selectAll}
                        onClick={selection.selectAll}
                      >
                        {t('catalog.selectAllMatching', { total: format().number(total) })}
                      </button>
                    )}
                  {canEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      tone="neutral"
                      onClick={() =>
                        void navigate({
                          to: '/$workspace/catalog/$entityTypeId/grid',
                          params: { workspace, entityTypeId },
                          // Only the ticked records, unless everything the filters match is selected
                          search: selection.all
                            ? search
                            : { ...search, records: [...selection.ids] }
                        })
                      }
                    >
                      {t('catalog.bulkEdit')}
                    </Button>
                  )}
                  {canEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      tone="neutral"
                      onClick={() => setBulkOpen(true)}
                    >
                      {t('catalog.bulkAction')}
                    </Button>
                  )}
                  {canEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      tone="neutral"
                      onClick={() => setTaskSelection(selectionOf(entityTypeId, selection, filter))}
                    >
                      {t('tasks.assign')}
                    </Button>
                  )}
                  {aiActions && (
                    <Menu>
                      <MenuTrigger render={<Button size="sm" variant="outline" tone="neutral" />}>
                        {t('catalog.aiActions')}
                        <ChevronDownIcon />
                      </MenuTrigger>
                      <MenuContent align="start">
                        {canGenerate && (
                          <MenuItem onClick={() => setGenerateOpen(true)}>
                            {t('ai.generateContent')}
                          </MenuItem>
                        )}
                        {canExtract && (
                          <MenuItem onClick={() => setExtractOpen(true)}>
                            {t('ai.extractFromFiles')}
                          </MenuItem>
                        )}
                        {canClassify && (
                          <MenuItem onClick={() => setClassifyOpen(true)}>
                            {t('ai.suggestClassification')}
                          </MenuItem>
                        )}
                      </MenuContent>
                    </Menu>
                  )}
                  {canRelease && (
                    <Menu>
                      <MenuTrigger render={<Button size="sm" variant="outline" tone="neutral" />}>
                        {t('catalog.releaseActions')}
                        <ChevronDownIcon />
                      </MenuTrigger>
                      <MenuContent align="start">
                        <MenuItem onClick={() => setReleaseOpen(true)}>
                          {t('channels.createRelease')}
                        </MenuItem>
                        <MenuItem onClick={() => setPublishOpen(true)}>
                          {t('workspacePublications.publishToWorkspace')}
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  )}
                  <Button
                    className={styles.selectionClear}
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    aria-label={t('catalog.clearSelection')}
                    onClick={selection.clear}
                  >
                    <CloseIcon />
                  </Button>
                </section>
              )}
            </>
          )}
        </div>
      </div>
      {releaseOpen && (
        <CreateReleaseDialog
          channels={channels.data ?? []}
          entityTypeId={entityTypeId}
          selectedIds={selection.all ? [] : [...selection.ids]}
          filter={search.archive === undefined ? filter : undefined}
          views={views.data ?? []}
          openView={view && matchesView(search, view) ? view.id : undefined}
          onCreated={(channel, release) => {
            setInitialRelease(release.id);
            setInitialRecurring(false);
            setReleaseOpen(false);
            setReleaseChannel(channel);
          }}
          onRepeated={channel => {
            setInitialRelease(undefined);
            setInitialRecurring(true);
            setReleaseOpen(false);
            setReleaseChannel(channel);
          }}
          onClose={() => setReleaseOpen(false)}
        />
      )}
      {publishOpen && (
        <PublishToWorkspaceDialog
          entityTypeId={entityTypeId}
          // The state of deletion of archived records is not something a search can be saved with
          filter={search.archive === undefined ? filter : undefined}
          view={view && matchesView(search, view) ? view : undefined}
          ids={selection.all ? [] : [...selection.ids]}
          onClose={() => setPublishOpen(false)}
        />
      )}
      {releaseChannel && (
        <ReleasesDialog
          channel={releaseChannel}
          initialRelease={initialRelease}
          initialRecurring={initialRecurring}
          onClose={() => setReleaseChannel(null)}
        />
      )}
      {taskSelection && (
        <TaskAssignmentDialog
          target={{ selection: taskSelection }}
          onClose={() => setTaskSelection(undefined)}
          onSave={task => {
            setTaskSelection(undefined);
            void navigate({
              to: '/$workspace/tasks',
              params: { workspace },
              search: { view: 'created', task: task.id }
            });
          }}
        />
      )}
      {generateOpen && (
        <GenerateContentDialog
          selection={selectionOf(entityTypeId, selection, filter)}
          selectionLabel={selectedText(selectedCount)}
          onClose={() => setGenerateOpen(false)}
        />
      )}
      {extractOpen && (
        <ExtractDialog
          target={{ selection: selectionOf(entityTypeId, selection, filter) }}
          onClose={() => setExtractOpen(false)}
        />
      )}
      {classifyOpen && (
        <ClassifyManyDialog
          canBeCategorized={entityType.can_be_categorized}
          selection={selectionOf(entityTypeId, selection, filter)}
          selectionLabel={selectedText(selectedCount)}
          onClose={() => setClassifyOpen(false)}
        />
      )}
      {bulkOpen && (
        <BulkActionDialog
          entityTypeId={entityTypeId}
          selection={selectionOf(entityTypeId, selection, filter)}
          selectionLabel={selectedText(selectedCount)}
          locale={search.locale}
          scope={bulkChannel === undefined ? undefined : channelScope(bulkChannel)}
          onClose={() => setBulkOpen(false)}
        />
      )}
      {archiving && (
        <ArchiveDialog
          entityId={archiving.id}
          title={archiving.title}
          onClose={() => setArchiving(null)}
          onArchived={refreshRecords}
        />
      )}
      {policyOpen && archiveInfo.data && (
        <PolicyDialog
          months={archiveInfo.data.delete_after_months}
          onClose={() => setPolicyOpen(false)}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('catalog.delete', { title: deleting?.title ?? '' })}
        description={
          deleting?.archived ? t('archive.deleteDescription') : t('catalog.theRecordIsDeletedWith')
        }
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
};
