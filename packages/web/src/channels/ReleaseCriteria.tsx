import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import type { ReleaseSelectionInput } from '@hyllahq/api-types/releasesContract';
import type { SavedView } from '@hyllahq/api-types/savedViewsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import type { OwnScope } from '../criteria/conditionRows';
import { CriteriaField } from '../criteria/CriteriaField';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { type EditedCriteria, NO_CRITERIA } from '../criteria/useCriteria';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { withoutPlace } from '../targets/targetText';
import { ReleaseCriteriaDialog } from '../releases/ReleaseCriteriaDialog';
import { releaseCriteriaQuery, usePlaceLabel } from '../releases/releaseQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';
import { Pagination } from './Pagination';

const asksReady = ({ conditions }: RecordFilter) =>
  conditions.some(condition => condition.field === 'readiness');

export type RecordsChoice = {
  /** Only the ticked records, instead of what the criteria match */
  ticked: boolean;
  /** The saved view the release follows; '' for the search of the list */
  viewId: string;
  ready: boolean;
};

/** The search is what a release is made from, unless records were ticked in an unfiltered list. */
export const initialChoice = (
  filter: RecordFilter | undefined,
  tickedCount: number,
  openView: string | undefined
): RecordsChoice => ({
  ticked:
    filter === undefined ||
    // The header of the list sets the channel by itself, so nobody chose it as a criterion
    (tickedCount > 0 && filter.conditions.every(one => one.field === 'channel')),
  viewId: openView ?? '',
  ready: false
});

export const selectionFor = (
  entityTypeId: string,
  { ticked, viewId, ready }: RecordsChoice,
  ids: string[],
  filter: RecordFilter | undefined,
  deliver: boolean
): ReleaseSelectionInput => {
  if (ticked) return { entity_type_id: entityTypeId, ids };
  return {
    entity_type_id: entityTypeId,
    ...(viewId === ''
      ? { record_filter: filter ?? { match: 'all', conditions: [] } }
      : { view_id: viewId }),
    // The pre-check of a delivery holds back what is not ready by itself
    ready: ready && !deliver
  };
};

/** How many records the criteria of a release match now, and the criteria as it would use them. */
const useReleasePreview = ({
  channel,
  locale,
  selection,
  enabled
}: OwnScope & { selection: ReleaseSelectionInput; enabled: boolean }) => {
  const workspace = useWorkspaceId();
  return useQuery({
    // Under the record searches, so that it is refreshed with them
    queryKey: ['entities', 'search', workspace, 'release-criteria', channel, locale, selection],
    queryFn: () => api.releases.previewCriteria({ workspace, channel, locale, selection }),
    enabled: enabled && channel !== '',
    placeholderData: keepPreviousData,
    retry: false
  });
};

const Matches = ({ preview }: { preview: ReturnType<typeof useReleasePreview> }) =>
  preview.error ? (
    <p role="alert">{errorMessage(preview.error)}</p>
  ) : (
    <p className={styles.muted} role="status">
      {preview.data && t('categories.ruleMatches', { count: preview.data.total })}
    </p>
  );

/** Which records a new release holds: the ticked ones, or those that criteria match. */
export const ReleaseRecordsFields = ({
  place,
  own,
  entityTypeId,
  criteria,
  counted,
  choice,
  tickedCount,
  hasSearch,
  views,
  deliver,
  onChange
}: {
  /** The channel and locale of a snapshot; null when they follow from the targets */
  place: OwnScope | null;
  /** Completes conditions that need a channel and locale */
  own: OwnScope;
  entityTypeId: string;
  criteria: EditedCriteria;
  /** What to count the matches of */
  counted: ReleaseSelectionInput;
  choice: RecordsChoice;
  tickedCount: number;
  hasSearch: boolean;
  views: readonly SavedView[];
  deliver: boolean;
  onChange: (choice: RecordsChoice) => void;
}) => {
  const preview = useReleasePreview({
    ...(place ?? own),
    selection: counted,
    enabled: place !== null && !choice.ticked
  });
  // Also when it is a saved view that asks for it
  const asked = asksReady(
    place === null ? criteria.filter : (preview.data?.record_filter ?? NO_CRITERIA)
  );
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
              {choice.viewId !== '' && criteria.draft === null && (
                <p className={styles.muted}>{t('channels.releaseFollowsText')}</p>
              )}
            </Field>
          )}
          <CriteriaField
            entityTypeId={entityTypeId}
            criteria={criteria}
            shown={place === null ? withoutPlace(criteria.filter) : preview.data?.record_filter}
            view={views.find(view => view.id === choice.viewId)?.name}
            own={own}
          />
          {place === null ? (
            <p className={styles.muted}>{t('releases.countedPerTarget')}</p>
          ) : (
            <Matches preview={preview} />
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
export const ReleaseCriteriaPanel = ({
  release,
  own,
  edited
}: {
  release: Parameters<typeof releaseCriteriaQuery>[1];
  /** Completes conditions that need a channel and locale */
  own?: OwnScope;
  /** Set while other criteria can still be chosen, with the targets to count products for */
  edited?: { criteria: EditedCriteria; targets: readonly string[] } | undefined;
}) => {
  const workspace = useWorkspaceId();
  const placeLabel = usePlaceLabel();
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState(false);
  const criteria = useQuery({
    ...releaseCriteriaQuery(workspace, release, offset),
    placeholderData: keepPreviousData
  });
  const made = criteria.data?.criteria;
  const channels = criteria.data?.channels ?? [];
  // Each channel then asks for its own completeness and readiness
  const shown = (filter: RecordFilter) => (channels.length > 1 ? withoutPlace(filter) : filter);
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
  const readyToo =
    made.record_filter !== null && made.ready && !asksReady(made.record_filter)
      ? t('channels.releaseReadyWords')
      : null;
  // What was found before says nothing about other criteria
  const changed = edited !== undefined && edited.criteria.draft !== null;
  const filter = edited?.criteria.known ? edited.criteria.filter : made.record_filter;
  return (
    <section aria-label={t('channels.releaseCriteria')}>
      <h3>{t('channels.releaseCriteria')}</h3>
      {made.view && !changed && (
        <p>
          {made.view.name === null
            ? t('channels.releaseViewGone')
            : made.frozen
              ? t('channels.releaseFollowedView', { view: made.view.name })
              : t('channels.releaseFollowsView', { view: made.view.name })}
        </p>
      )}
      {changed && made.view?.name != null && (
        <p className={styles.muted}>{t('conditions.copyOfView', { view: made.view.name })}</p>
      )}
      {filter && (
        <p>
          <CriteriaSummary
            criteria={{ entity_type_id: made.entity_type_id, record_filter: shown(filter) }}
          />
          {readyToo && ` · ${readyToo}`}
        </p>
      )}
      {edited && (
        <p>
          <Button variant="outline" tone="neutral" size="sm" onClick={() => setEditing(true)}>
            {t(
              made.view?.name != null && !changed
                ? 'conditions.editCopy'
                : 'conditions.editCriteria'
            )}
          </Button>{' '}
          {changed && edited.criteria.undo && (
            <Button variant="ghost" tone="neutral" size="sm" onClick={edited.criteria.undo}>
              {t('conditions.undoChanges')}
            </Button>
          )}
        </p>
      )}
      {edited && editing && (
        <ReleaseCriteriaDialog
          entityTypeId={made.entity_type_id}
          criteria={edited.criteria}
          targets={edited.targets}
          view={made.view?.name}
          own={own}
          onClose={() => setEditing(false)}
        />
      )}
      <p className={styles.muted}>
        {made.frozen ? t('channels.releaseCriteriaFrozen') : t('channels.releaseCriteriaLive')}
      </p>
      {!changed &&
        channels.map(({ matched, ineligible, not_ready, ...place }) => (
          <p key={`${place.channel} ${place.locale}`}>
            {[
              ...(channels.length > 1 ? [placeLabel(place)] : []),
              t('channels.releaseMatched', { count: matched }),
              ...(ineligible > 0 ? [t('channels.releaseIneligible', { count: ineligible })] : []),
              ...(not_ready > 0 ? [t('channels.releaseNotReady', { count: not_ready })] : [])
            ].join(' · ')}
          </p>
        ))}
    </section>
  );
};
