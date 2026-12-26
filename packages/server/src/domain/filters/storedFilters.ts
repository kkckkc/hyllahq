import type { CategoryRule, SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import {
  fromFlatFilter,
  inNewForm,
  inNewReleaseForm,
  type RecordSearch
} from '@hyllahq/api-types/recordFilterConversion';
import type { ReleaseSelection } from '@hyllahq/api-types/releasesContract';
import type { PublicationSelection } from '@hyllahq/api-types/workspacePublicationsContract';
import type { DatabaseAdapter } from '../../db/database';
import type { ResolvedCriteria } from '../releases/db/releasesDatabase';
import { readRuleDefinition } from '../rules/db/rulesDatabase';
import type { StoredFilterKind } from './db/storedFiltersDatabase';

/*
 * Filters were stored as flat search parameters before there were conditions. They are read in
 * either form and always written in the new one.
 */

type Old = { filter?: EntitySearchFilterInput; record_filter?: undefined };

/** What the `query` of a saved view holds. */
export const readViewSearch = (stored: RecordSearch | EntitySearchFilterInput): RecordSearch =>
  'record_filter' in stored ? stored : fromFlatFilter(stored);

/** The criteria of a smart category; null for a manual one. */
export const readSmartCriteria = (
  stored: SmartCriteria | CategoryRule | null
): SmartCriteria | null => {
  if (stored === null || 'record_filter' in stored) return stored;
  const { entity_type_id, applies_to, ...flat } = stored;
  return {
    entity_type_id,
    ...(applies_to === undefined ? {} : { applies_to }),
    record_filter: fromFlatFilter(flat).record_filter
  };
};

export const readReleaseSelection = (stored: ReleaseSelection | Old) =>
  inNewReleaseForm(stored) as ReleaseSelection;

export const readResolvedCriteria = (stored: ResolvedCriteria | Old | null) =>
  stored === null ? null : (inNewReleaseForm(stored) as ResolvedCriteria);

export const readPublicationSelections = (stored: readonly (PublicationSelection | Old)[]) =>
  stored.map(selection => inNewForm(selection) as PublicationSelection);

const readers: Record<StoredFilterKind, (stored: never) => unknown> = {
  view: readViewSearch,
  category: readSmartCriteria,
  release: readReleaseSelection,
  resolved_release: readResolvedCriteria,
  recurring: readReleaseSelection,
  publication: readPublicationSelections,
  rule: readRuleDefinition
};

/**
 * Rewrites what is stored in the old form, which then holds the same records. Run when the server
 * starts; what has been rewritten is not looked at again. Returns how many were.
 */
export const convertStoredFilters = async (db: DatabaseAdapter) => {
  let converted = 0;
  for (const [kind, read] of Object.entries(readers) as [
    StoredFilterKind,
    (typeof readers)['view']
  ][]) {
    for (const row of await db.storedFilters.listOld(kind)) {
      const value = JSON.stringify(read(JSON.parse(row.value) as never));
      if (await db.storedFilters.replace(kind, row, value)) converted++;
    }
  }
  return converted;
};
