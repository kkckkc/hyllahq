import {
  type ArchiveState,
  archiveStateSchema,
  type AttributeFilter
} from '@hyllahq/api-types/entitiesContract';
import {
  type EntityStatus,
  entityStatuses,
  type RecordReadiness
} from '@hyllahq/api-types/recordBasics';
import { type RecordFilter, recordFilterSchema } from '@hyllahq/api-types/recordFilter';
import type { ListingStatus, SignalKind } from '@hyllahq/api-types/signalsContract';
import { parseAttributeFilters, parseIdList } from './facetFilters';
import { statusOf } from './filterShortcuts';
import { parseSignalSearch } from './signalSearch';

/** What the URL of the record list holds. */
export type CatalogSearch = {
  /**
   * Conditions, while they are edited one by one instead of in the filter panel; the parameters
   * below that narrow the list are then left out
   */
  filter?: RecordFilter;
  q?: string;
  status?: EntityStatus;
  /** With the archived status: only those that can be deleted or wait to be delisted */
  archive?: ArchiveState;
  /** Family ids: only records of any of those families */
  families?: string[];
  /** A catalog code: only records in that catalog */
  catalog?: string;
  /** Category ids: only records in any of them or below them */
  categories?: string[];
  /** A category tree code: only records in no category of that tree */
  uncategorized?: string;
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
  /** Only records at least this complete, in percent */
  completenessMin?: number;
  /** With the channel and locale ('' for a channel without one): only records so for them */
  readiness?: RecordReadiness;
  readinessChannel?: string;
  readinessLocale?: string;
  /** With the kind: filters and sorts by the latest channel signal of the record or its variants */
  signalChannel?: string;
  signalKind?: SignalKind;
  /** The signal's locale; '' for a signal about the whole channel; any when left out */
  signalLocale?: string;
  signalStatuses?: ListingStatus[];
  signalMin?: number;
  signalMax?: number;
  signalSort?: 'asc' | 'desc';
  /** Attribute ids shown as columns; the key attributes when left out */
  columns?: string[];
  /** The id of the saved view that was opened */
  view?: string;
  page?: number;
};

/** The parameters from before conditions, which the filter panel still keeps in the URL. */
const validatePanelSearch = (search: Record<string, unknown>): CatalogSearch => {
  const page = Number(search['page']);
  const status = entityStatuses.find(candidate => candidate === search['status']);
  const archiveState = archiveStateSchema.safeParse(search['archive']).data;
  return {
    ...(typeof search['q'] === 'string' && search['q'] !== '' ? { q: search['q'] } : {}),
    ...(status ? { status } : {}),
    ...(status === 'archived' && archiveState ? { archive: archiveState } : {}),
    ...(parseIdList(search['families'] ?? search['family']).length > 0
      ? { families: parseIdList(search['families'] ?? search['family']) }
      : {}),
    ...(typeof search['catalog'] === 'string' && search['catalog'] !== ''
      ? { catalog: search['catalog'] }
      : {}),
    ...(parseIdList(search['categories'] ?? search['category']).length > 0
      ? { categories: parseIdList(search['categories'] ?? search['category']) }
      : {}),
    ...(typeof search['uncategorized'] === 'string' && search['uncategorized'] !== ''
      ? { uncategorized: search['uncategorized'] }
      : {}),
    ...(typeof search['channel'] === 'string' && search['channel'] !== ''
      ? { channel: search['channel'] }
      : {}),
    ...(typeof search['locale'] === 'string' && search['locale'] !== ''
      ? { locale: search['locale'] }
      : {}),
    ...(parseAttributeFilters(search['attributes']).length > 0
      ? { attributes: parseAttributeFilters(search['attributes']) }
      : {}),
    ...(typeof search['outdated'] === 'string' && search['outdated'] !== ''
      ? { outdated: search['outdated'] }
      : {}),
    ...(typeof search['completenessChannel'] === 'string' &&
    search['completenessChannel'] !== '' &&
    typeof search['completenessLocale'] === 'string'
      ? {
          completenessChannel: search['completenessChannel'],
          completenessLocale: search['completenessLocale']
        }
      : {}),
    ...(search['incomplete'] === true || search['incomplete'] === 'true'
      ? { incomplete: true }
      : {}),
    ...(Number.isInteger(Number(search['completenessMin'])) &&
    Number(search['completenessMin']) >= 1 &&
    Number(search['completenessMin']) <= 100
      ? { completenessMin: Number(search['completenessMin']) }
      : {}),
    ...((search['readiness'] === 'ready' || search['readiness'] === 'not_ready') &&
    typeof search['readinessChannel'] === 'string' &&
    search['readinessChannel'] !== '' &&
    typeof search['readinessLocale'] === 'string'
      ? {
          readiness: search['readiness'],
          readinessChannel: search['readinessChannel'],
          readinessLocale: search['readinessLocale']
        }
      : {}),
    ...parseSignalSearch(search),
    ...(Array.isArray(search['columns'])
      ? { columns: search['columns'].filter(column => typeof column === 'string') }
      : {}),
    ...(typeof search['view'] === 'string' && search['view'] !== ''
      ? { view: search['view'] }
      : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {})
  };
};

/** The search without what narrows the list by the parameters of the filter panel. */
export const withoutPanelFilters = ({
  q: _q,
  status: _status,
  families: _families,
  catalog: _catalog,
  categories: _categories,
  uncategorized: _uncategorized,
  channel: _channel,
  attributes: _attributes,
  outdated: _outdated,
  incomplete: _incomplete,
  completenessMin: _completenessMin,
  readiness: _readiness,
  readinessChannel: _readinessChannel,
  readinessLocale: _readinessLocale,
  signalStatuses: _signalStatuses,
  signalMin: _signalMin,
  signalMax: _signalMax,
  ...rest
}: CatalogSearch): CatalogSearch => rest;

/** The search of a URL, leaving out what is not valid. */
export const validateCatalogSearch = (search: Record<string, unknown>): CatalogSearch => {
  const filter = recordFilterSchema.safeParse(search['filter']).data;
  if (filter === undefined) return validatePanelSearch(search);
  // The state of deletion is only asked of archived records
  const status = statusOf(filter);
  return { ...withoutPanelFilters(validatePanelSearch({ ...search, status })), filter };
};
