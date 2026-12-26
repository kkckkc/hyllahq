import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { Release, ReleaseSelectionInput } from '@hyllahq/api-types/releasesContract';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
import { PAGE, Pagination } from './Pagination';

const asksReady = ({ conditions }: RecordFilter) =>
  conditions.some(condition => condition.field === 'readiness');

/** What the header of the list sets by itself, which nobody chose as a criterion. */
const NOT_CHOSEN = new Set([
  'channel',
  'locale',
  'completeness_channel',
  'completeness_locale',
  'readiness_channel',
  'readiness_locale',
  'signal_sort'
]);

export type RecordsChoice = {
  /** Only the ticked records, instead of what the criteria match */
  ticked: boolean;
  /** The saved view the release follows; '' for the search of the list */
  viewId: string;
  ready: boolean;
};

/** The search is what a release is made from, unless records were ticked in an unfiltered list. */
export const initialChoice = (
  filter: EntitySearchFilterInput | undefined,
  tickedCount: number,
  openView: string | undefined
): RecordsChoice => ({
  ticked:
    filter === undefined ||
    (tickedCount > 0 && Object.keys(filter).every(key => NOT_CHOSEN.has(key))),
  viewId: openView ?? '',
  ready: false
});

export const selectionFor = (
  entityTypeId: string,
  { ticked, viewId, ready }: RecordsChoice,
  ids: string[],
  filter: EntitySearchFilterInput | undefined,
  deliver: boolean
): ReleaseSelectionInput => {
  if (ticked) return { entity_type_id: entityTypeId, ids };
  return {
    entity_type_id: entityTypeId,
    ...(viewId === '' ? { filter: filter ?? {} } : { view_id: viewId }),
    // The pre-check of a delivery holds back what is not ready by itself
    ready: ready && !deliver
  };
};

/** Which records a new release holds: the ticked ones, or those that criteria match. */
export const ReleaseRecordsFields = ({
  channel,
  locale,
  selection,
  choice,
  tickedCount,
  hasSearch,
  views,
  deliver,
  onChange
}: {
  channel: string;
  locale: string;
  selection: ReleaseSelectionInput;
  choice: RecordsChoice;
  tickedCount: number;
  hasSearch: boolean;
  views: readonly SavedView[];
  deliver: boolean;
  onChange: (choice: RecordsChoice) => void;
}) => {
  const workspace = useWorkspaceId();
  const preview = useQuery({
    // Under the record searches, so that it is refreshed with them
    queryKey: ['entities', 'search', workspace, 'release-criteria', channel, locale, selection],
    queryFn: () => api.releases.previewCriteria({ workspace, channel, locale, selection }),
    enabled: !choice.ticked && channel !== '',
    placeholderData: keepPreviousData,
    retry: false
  });
  // Also when it is a saved view that asks for it
  const asked = preview.data && asksReady(preview.data.record_filter);
  return (
    <>
      <Field>
        <FieldLabel render={<span />}>{t('channels.releaseRecords')}</FieldLabel>
        <fieldset aria-label={t('channels.releaseRecords')} className={styles.modes}>
          {[false, true]
            .filter(ticked => (ticked ? tickedCount > 0 : hasSearch))
            .map(ticked => (
              <label key={String(ticked)} className={styles.mode}>
                <input
                  type="radio"
                  name="release-records"
                  checked={choice.ticked === ticked}
                  onChange={() => onChange({ ...choice, ticked })}
                />
                <span>
                  <strong>
                    {ticked
                      ? t('channels.releaseOnlySelected', { count: tickedCount })
                      : t('channels.releaseMatching')}
                  </strong>
                  <span className={styles.muted}>
                    {ticked
                      ? t('channels.releaseOnlySelectedText')
                      : t('channels.releaseMatchingText')}
                  </span>
                </span>
              </label>
            ))}
        </fieldset>
      </Field>
      {!choice.ticked && (
        <>
          {views.length > 0 && (
            <Field>
              <FieldLabel>{t('channels.releaseCriteriaFrom')}</FieldLabel>
              <ChoiceSelect
                label={t('channels.releaseCriteriaFrom')}
                value={choice.viewId}
                items={[
                  { value: '', label: t('channels.releaseCurrentSearch') },
                  ...views.map(view => ({
                    value: view.id,
                    label: t('channels.releaseSavedView', { view: view.name })
                  }))
                ]}
                onChange={viewId => onChange({ ...choice, viewId })}
              />
              {choice.viewId !== '' && (
                <p className={styles.muted}>{t('channels.releaseFollowsText')}</p>
              )}
            </Field>
          )}
          {preview.error ? (
            <p role="alert">{errorMessage(preview.error)}</p>
          ) : (
            preview.data && (
              <div>
                <p>
                  <CriteriaSummary
                    criteria={{
                      entity_type_id: selection.entity_type_id,
                      record_filter: preview.data.record_filter
                    }}
                  />
                </p>
                <p className={styles.muted} role="status">
                  {t('categories.ruleMatches', { count: preview.data.total })}
                </p>
              </div>
            )
          )}
          <div>
            <Checkbox
              checked={deliver || asked || choice.ready}
              disabled={deliver || asked}
              onCheckedChange={ready => onChange({ ...choice, ready })}
            >
              {t('channels.releaseOnlyReady')}
            </Checkbox>
            <p className={styles.muted}>
              {asked
                ? t('channels.releaseReadyAsked')
                : deliver
                  ? t('channels.releaseReadyAlways')
                  : t('channels.releaseReadyText')}
            </p>
          </div>
        </>
      )}
    </>
  );
};

/** What a release was made from: its criteria, or the records that were ticked. */
export const ReleaseCriteriaPanel = ({ release }: { release: Release }) => {
  const workspace = useWorkspaceId();
  const [offset, setOffset] = useState(0);
  const { channel, id } = release;
  const criteria = useQuery({
    queryKey: [
      'release-criteria',
      workspace,
      channel,
      id,
      release.status,
      release.publication?.revision,
      offset
    ],
    queryFn: () => api.releases.criteria({ workspace, channel, id, offset, limit: PAGE }),
    placeholderData: keepPreviousData
  });
  const made = criteria.data;
  if (criteria.error) return <p role="alert">{errorMessage(criteria.error)}</p>;
  if (!made) return null;
  if (made.kind === 'selection') {
    return (
      <section aria-label={t('channels.releaseRecords')}>
        <h3>{t('channels.releaseRecords')}</h3>
        <details>
          <summary>{t('channels.releaseMadeFromSelection', { count: made.total })}</summary>
          <ul>
            {made.ids.map(entityId => (
              <li key={entityId}>
                <Link
                  to="/$workspace/catalog/$entityTypeId/$entityId"
                  params={{ workspace, entityTypeId: made.entity_type_id, entityId }}
                >
                  {made.titles[entityId] ?? entityId}
                </Link>{' '}
                <span className={styles.code}>{entityId}</span>
              </li>
            ))}
          </ul>
          <Pagination offset={offset} total={made.total} onChange={setOffset} />
        </details>
      </section>
    );
  }
  return (
    <section aria-label={t('channels.releaseCriteria')}>
      <h3>{t('channels.releaseCriteria')}</h3>
      {made.view && (
        <p>
          {made.view.name === null
            ? t('channels.releaseViewGone')
            : made.frozen
              ? t('channels.releaseFollowedView', { view: made.view.name })
              : t('channels.releaseFollowsView', { view: made.view.name })}
        </p>
      )}
      {made.record_filter && (
        <p>
          <CriteriaSummary
            criteria={{ entity_type_id: made.entity_type_id, record_filter: made.record_filter }}
          />
          {made.ready && !asksReady(made.record_filter) && ` · ${t('channels.releaseReadyWords')}`}
        </p>
      )}
      <p className={styles.muted}>
        {made.frozen ? t('channels.releaseCriteriaFrozen') : t('channels.releaseCriteriaLive')}
      </p>
      {made.counts && (
        <p>
          {[
            t('channels.releaseMatched', { count: made.counts.matched }),
            ...(made.counts.ineligible > 0
              ? [t('channels.releaseIneligible', { count: made.counts.ineligible })]
              : []),
            ...(made.counts.not_ready > 0
              ? [t('channels.releaseNotReady', { count: made.counts.not_ready })]
              : [])
          ].join(' · ')}
        </p>
      )}
    </section>
  );
};
