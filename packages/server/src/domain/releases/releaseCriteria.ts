import { BULK_ACTION_MAX_RECORDS } from '@hyllahq/api-types/bulkActionsContract';
import { isSearchable } from '@hyllahq/api-types/recordBasics';
import type { Access } from '@hyllahq/api-types/permissions';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { ReleaseCriteriaErrorCode } from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import { asksUnreadableLocale, reachedSearch } from '../entities/searchReach';
import { filterProblems } from '../filters/filterProblems';
import { PermanentJobError } from '../jobs/jobRetry';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { ReleaseRequest } from './db/releasesDatabase';

const messages: Record<ReleaseCriteriaErrorCode, string> = {
  view_unavailable: 'The saved view of the release is gone or no longer shared',
  not_scored: 'The channel is not scored in this locale, so choose one of its locales',
  not_ready:
    'A release only holds ready records: the criteria can ask for those, where all of them must hold',
  broken_criteria:
    'The criteria refer to something that is gone, or ask what cannot be asked, so nothing is selected',
  no_matches: 'No records match the criteria',
  too_many_matches: `The criteria match more than ${BULK_ACTION_MAX_RECORDS} records; narrow them`
};

/** The criteria cannot be used as they are; trying again changes nothing. */
export class ReleaseCriteriaError extends PermanentJobError {
  constructor(readonly code: ReleaseCriteriaErrorCode) {
    super(messages[code]);
  }
}

type Asked = Pick<ReleaseRequest, 'workspace_id' | 'locale' | 'created_by' | 'selection'>;

/** The view a release follows, if whoever made the release may see it; null otherwise. */
export const followedView = async (
  db: DatabaseAdapter,
  { workspace_id, created_by, selection }: Pick<Asked, 'workspace_id' | 'created_by' | 'selection'>
) => {
  if (selection.view_id === undefined) return null;
  const view = await db.savedViews.getView(workspace_id, selection.view_id);
  return view !== null &&
    view.entity_type_id === selection.entity_type_id &&
    (view.visibility === 'workspace' || view.user_id === created_by)
    ? view
    : null;
};

/** The locales a channel has completeness for; '' when it has no enabled one. */
const scoredLocales = async (db: DatabaseAdapter, channel: ChannelDb) => {
  const locales = await db.locales.listLocales(channel.workspace_id);
  const enabled = new Set(locales.filter(locale => locale.enabled).map(locale => locale.code));
  const scored = channel.locale_codes.filter(code => enabled.has(code));
  return scored.length > 0 ? scored : [''];
};

/** The criteria as they are now, with completeness and readiness those of the release's channel and locale. */
export const currentCriteria = async (db: DatabaseAdapter, asked: Asked, channel: ChannelDb) => {
  const { selection, locale } = asked;
  const view = await followedView(db, asked);
  if (selection.view_id !== undefined && view === null) {
    throw new ReleaseCriteriaError('view_unavailable');
  }
  const { match, conditions } = view?.record_filter ??
    selection.record_filter ?? { match: 'all', conditions: [] };
  const readiness = conditions.flatMap(one => (one.field === 'readiness' ? [one.value] : []));
  // It is checked for each product after the search, when other ways to match cannot be told
  if (
    readiness.includes('not_ready') ||
    (readiness.length > 0 && match === 'any' && conditions.length > 1)
  ) {
    throw new ReleaseCriteriaError('not_ready');
  }
  const ready = readiness.length > 0 || selection.ready;
  const limited = conditions.some(one => one.field === 'completeness');
  // Where nothing is scored every record would count as complete, and as ready
  if ((limited || ready) && !(await scoredLocales(db, channel)).includes(locale)) {
    throw new ReleaseCriteriaError('not_scored');
  }
  const record_filter: RecordFilter = {
    match,
    conditions: conditions
      // A view saved before searches had a minimum length may hold a shorter one, which lists ignore
      .filter(one => one.field !== 'text' || isSearchable(one.text))
      .map(one =>
        one.field === 'completeness' || one.field === 'readiness'
          ? { ...one, channel: channel.code, locale }
          : one
      )
  };
  if ((await filterProblems(db, asked.workspace_id, record_filter)).length > 0) {
    throw new ReleaseCriteriaError('broken_criteria');
  }
  return { record_filter, view_name: view?.name ?? null };
};

/** The search of the criteria, held to what the user can read. */
export const criteriaSearch = async (
  db: DatabaseAdapter,
  access: Access,
  asked: Asked,
  record_filter: RecordFilter
) => {
  const search = { record_filter, entity_type_id: asked.selection.entity_type_id };
  if (asksUnreadableLocale(access, search)) {
    throw new PermanentJobError('The criteria ask about a locale that cannot be read');
  }
  return reachedSearch(db, access, asked.workspace_id, search);
};

/**
 * The products the criteria match now, and the criteria as used. What is stored of readiness can be
 * behind, so it is left out of the search: with `ready` the caller checks each product instead.
 */
export const resolveCriteria = async (
  db: DatabaseAdapter,
  access: Access,
  asked: Asked,
  channel: ChannelDb
) => {
  const criteria = await currentCriteria(db, asked, channel);
  const { match, conditions } = criteria.record_filter;
  const others = conditions.filter(one => one.field !== 'readiness');
  const products = await db.entities.searchEntityIds(
    asked.workspace_id,
    await criteriaSearch(db, access, asked, { match, conditions: others })
  );
  if (products.length === 0) throw new ReleaseCriteriaError('no_matches');
  if (products.length > BULK_ACTION_MAX_RECORDS) throw new ReleaseCriteriaError('too_many_matches');
  return { products, criteria, ready: others.length < conditions.length || asked.selection.ready };
};
