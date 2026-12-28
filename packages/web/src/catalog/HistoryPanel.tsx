import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { actorKind, groupByDay, timeLabel } from '../audit/auditDisplay';
import { currentUserQuery } from '../auth/session';
import { useCan, useMustPropose } from '../auth/workspaceAccess';
import { hueOf, initialsOf } from '../home/actorAvatar';
import { membersQuery } from '../members/memberQueries';
import { invalidateAssetData } from '../assets/assetCache';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import type {
  HistoryChange,
  HistoryFilter,
  HistorySource,
  HistoryVersion
} from '@hyllahq/api-types/historyContract';
import {
  attributeIdOf,
  describeChange,
  describeSummary,
  matchingKinds,
  type Names,
  referencedRecords
} from './historyChanges';
import { ChangeGroups } from './ChangeGroups';
import { channelsQuery } from '../entities/entityTypeQueries';
import { groupLive, liveVersions, timelineOf } from './historyTimeline';
import { HistoryToolbar } from './HistoryToolbar';
import { VersionView } from './VersionView';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import { familiesQuery } from '../entities/entityTypeQueries';
import detailStyles from './EntityDetailPage.module.css';
import styles from './HistoryPanel.module.css';
import {
  HISTORY_PAGE_SIZE,
  historyCompareQuery,
  historyListQuery,
  historyLiveQuery,
  historyVersionQuery
} from './historyQueries';
import { relativeTime } from './relativeTime';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** What is about to be restored: a whole version, or one change to what it was as of a version. */
type Restoring = { sequence: number; change?: HistoryChange };

/** How long typing has to pause before the history is filtered by it. */
const TYPING_PAUSE_MS = 250;

/** The fields of a record that a restore can put back; the others say how it is built. */
const RESTORABLE_FIELDS = ['status', 'family_id'];

/**
 * The versions of a record. One version is compared with the record as it is saved now, or shown
 * with what it changed; two are compared with each other. A version, or one old value, can be
 * restored, which writes a new version and keeps the others. `openVersion` is shown read-only in
 * place of the list.
 */
export const HistoryPanel = ({
  entityTypeId,
  entityId,
  groupOrder,
  canEdit,
  openVersion
}: {
  entityTypeId: string;
  entityId: string;
  /** The ids of the groups of the record's family, in the order they are shown */
  groupOrder: readonly string[];
  canEdit: boolean;
  openVersion?: number | undefined;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  // Null until one is picked
  const [chosenView, setView] = useState<'now' | 'changed' | null>(null);
  const [restoring, setRestoring] = useState<Restoring | null>(null);
  const [source, setSource] = useState<HistorySource>();
  const [typed, setTyped] = useState('');
  const [field, setField] = useState('');
  const policy = useMustPropose();

  const live = useQuery(historyLiveQuery(workspace, entityId));
  const channels = useQuery(channelsQuery(workspace));
  // What is selected may not be among the versions a new filter leaves
  const restart = () => {
    setPage(1);
    setSelected([]);
  };
  useEffect(() => {
    const next = typed.trim();
    if (next === field) return;
    const timer = setTimeout(() => {
      setField(next);
      setPage(1);
      setSelected([]);
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, field]);
  const filter = useMemo<HistoryFilter>(() => {
    const kinds = matchingKinds(field);
    return {
      ...(source === undefined ? {} : { source }),
      ...(field === '' ? {} : { field }),
      ...(kinds.length === 0 ? {} : { field_kinds: kinds.join(',') })
    };
  }, [source, field]);
  const filtered = source !== undefined || field !== '';

  const versions = useQuery(historyListQuery(workspace, entityId, page, filter));
  // The first version of a filtered list or a later page is not the latest
  const newest = useQuery(historyListQuery(workspace, entityId, 1));
  const attributes = useQuery(attributesQuery(workspace));
  const families = useQuery(familiesQuery(workspace, entityTypeId));
  const canSeeMembers = useCan('members.manage');
  const members = useQuery({
    ...membersQuery(workspace),
    enabled: canSeeMembers
  });
  const user = useQuery(currentUserQuery);
  const whoOf = (version: HistoryVersion) => {
    const kind = actorKind(version);
    if (version.actor === null) return version.job ?? t('common.system');
    if (kind === 'token') return version.token ?? t('audit.actorToken');
    return (
      members.data?.find(member => member.user_id === version.actor)?.display_name ??
      (version.actor === user.data?.id ? user.data.display_name : undefined) ??
      t('catalog.aMember')
    );
  };
  const attributeName = (id: string) =>
    (attributes.data ?? []).find(attribute => attribute.id === id)?.label ?? id;

  const attributeOf = (id: string) => (attributes.data ?? []).find(item => item.id === id);

  const [from, to] = [...selected].sort((a, b) => a - b);
  const comparing = from !== undefined && to !== undefined;
  const single = selected.length === 1 ? selected[0] : undefined;
  const chosen = versions.data?.items.find(version => version.sequence === single);
  const latest = newest.data?.items[0]?.sequence;
  // A version of a merged-away record says nothing about this one as a whole
  const ofThisRecord = (chosen?.merged_record ?? null) === null;
  // The latest version is the record as it is now, so there it is what it changed that tells more
  const view = !ofThisRecord ? 'changed' : (chosenView ?? (single === latest ? 'changed' : 'now'));
  const detail = useQuery({
    ...historyVersionQuery(workspace, entityId, single ?? 0, filter),
    enabled: single !== undefined && view === 'changed'
  });
  const sinceThen = useQuery({
    ...historyCompareQuery(workspace, entityId, single ?? 0, undefined, filter),
    enabled: single !== undefined && view === 'now'
  });
  const shown = single === undefined ? undefined : view === 'now' ? sinceThen.data : detail.data;
  const comparison = useQuery({
    ...historyCompareQuery(workspace, entityId, from ?? 0, to ?? 0, filter),
    enabled: comparing
  });
  const resolve = useRecordNames(
    workspace,
    referencedRecords([...(shown?.changes ?? []), ...(comparison.data?.changes ?? [])], attributeOf)
  );

  const names: Names = {
    attribute: attributeName,
    attributeOf,
    resolve,
    family: id => families.data?.find(family => family.id === id)?.label
  };

  const showVersion = (version: number | undefined, replace = false) =>
    navigate({
      to: '/$workspace/catalog/$entityTypeId/$entityId',
      params: { workspace, entityTypeId, entityId },
      search: { tab: 'history', ...(version === undefined ? {} : { version }) },
      replace
    });

  const restore = useMutation({
    mutationFn: ({ sequence, change }: Restoring) =>
      api.history.restore({
        workspace,
        id: entityId,
        sequence,
        ...(change ? { target: { kind: change.kind, target_key: change.target_key } } : {})
      }),
    onSuccess: async (result, { change }) => {
      setRestoring(null);
      if (openVersion !== undefined) void showVersion(undefined, true);
      setSelected([]);
      setPage(1);
      toasts.add({
        title:
          result.sequence === null
            ? t('catalog.alreadyAsItWas')
            : change
              ? t('catalog.oldValueRestored')
              : t('catalog.versionRestored')
      });
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
      await invalidateAssetData(queryClient, workspace);
    }
  });

  const toggle = (sequence: number) =>
    setSelected(current =>
      current.includes(sequence)
        ? current.filter(item => item !== sequence)
        : [...current.slice(-1), sequence]
    );

  // Versions from before a merge, on either record, cannot be restored
  const mayRestore = canEdit && !policy.all;
  const canRestore = (sequence: number) =>
    mayRestore &&
    versions.data?.items.find(version => version.sequence === sequence)?.restorable !== false;
  const canRestoreChange = (sequence: number) => (change: HistoryChange) => {
    if (!canRestore(sequence) || change.kind === 'conflict') return false;
    if (change.kind === 'field') {
      return RESTORABLE_FIELDS.includes(change.target_key) && change.old_value !== null;
    }
    // The change policy has everyone propose the values of some attributes
    const groups = change.kind === 'value' ? attributeOf(attributeIdOf(change.target_key)) : null;
    return !groups?.group_ids.some(group => policy.attributeGroups.includes(group));
  };
  // The old value of what a version changed is the one just before that version
  const singleFrom = single === undefined ? 0 : view === 'now' ? single : single - 1;
  const restoringLine = restoring?.change && describeChange(restoring.change, names);

  const dialog = (
    <ConfirmDialog
      open={restoring !== null}
      title={
        restoringLine
          ? t('catalog.restoreOldValueTitle', { label: restoringLine.label })
          : t('catalog.restoreVersion2', { restoring: restoring?.sequence ?? '' })
      }
      description={
        !restoringLine
          ? filtered && openVersion === undefined
            ? `${t('catalog.theRecordReturnsToHow')} ${t('catalog.restoreIgnoresFilter')}`
            : t('catalog.theRecordReturnsToHow')
          : restoringLine.before === undefined
            ? t('catalog.valueIsRemoved')
            : t('catalog.valueReturnsTo', { value: restoringLine.before })
      }
      error={restore.isError ? errorMessage(restore.error) : undefined}
      pending={restore.isPending}
      confirmLabel={t('catalog.restore')}
      destructive={false}
      onConfirm={() => restoring !== null && restore.mutate(restoring)}
      onClose={() => {
        setRestoring(null);
        restore.reset();
      }}
    />
  );

  if (openVersion !== undefined) {
    return (
      <>
        <VersionView
          entityId={entityId}
          sequence={openVersion}
          names={names}
          attributes={attributes.data ?? []}
          groupOrder={groupOrder}
          whoOf={whoOf}
          canRestore={mayRestore}
          onRestore={() => setRestoring({ sequence: openVersion })}
          onBack={() => void showVersion(undefined)}
        />
        {dialog}
      </>
    );
  }

  const liveIn = liveVersions(live.data?.channels ?? []);
  const liveGroups = groupLive(live.data?.channels ?? []);
  const channelLabel = (code: string) =>
    channels.data?.find(channel => channel.code === code)?.label ?? code;
  const timeline = timelineOf(versions.data?.items ?? [], versions.data?.releases ?? []);

  const total = versions.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));

  return (
    <>
      <HistoryToolbar
        workspace={workspace}
        entityId={entityId}
        source={source}
        onSource={next => {
          setSource(next);
          restart();
        }}
        field={typed}
        onField={setTyped}
        filter={filter}
      />
      <div className={styles.panel}>
        <div className={styles.list}>
          {groupByDay(timeline, new Date()).map(group => (
            <div key={group.day}>
              <div className={styles.day}>{group.day}</div>
              <ul className={styles.items} aria-label={`${t('catalog.versions')} · ${group.day}`}>
                {group.entries.map(entry => {
                  if (entry.kind === 'release') {
                    const { release } = entry;
                    return (
                      <li
                        key={release.id}
                        className={styles.release}
                        data-rollback={release.rollback}
                      >
                        <svg
                          className={styles.releaseIcon}
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d="m22 2-7 20-4-9-9-4z" />
                          <path d="M22 2 11 13" />
                        </svg>
                        <span className={styles.releaseText}>
                          <span className={styles.releaseTitle}>
                            <span className={styles.tag}>
                              {release.rollback ? t('catalog.rolledBack') : t('catalog.released')}
                            </span>
                            <Link
                              to="/$workspace/channels/$channel"
                              params={{ workspace, channel: release.channel }}
                              search={{ release: release.id }}
                            >
                              {release.name}
                            </Link>
                          </span>
                          <span className={styles.summary}>
                            {[
                              channelLabel(release.channel),
                              ...(release.locale === '' ? [] : [release.locale]),
                              ...(release.version === null
                                ? []
                                : [t('catalog.containsVersion', { sequence: release.version })])
                            ].join(' · ')}
                          </span>
                        </span>
                        <span className={styles.time}>{timeLabel(release.published_at)}</span>
                      </li>
                    );
                  }
                  const { version } = entry;
                  const liveChannels =
                    version.merged_record === null ? liveIn.get(version.sequence) : undefined;
                  const who = whoOf(version);
                  const kind = actorKind(version);
                  const isSelected = selected.includes(version.sequence);
                  return (
                    <li
                      key={version.sequence}
                      className={styles.row}
                      data-selected={isSelected}
                      data-current={version.sequence === latest}
                    >
                      <input
                        type="checkbox"
                        aria-label={t('catalog.selectVersion', {
                          sequence: version.sequence
                        })}
                        checked={isSelected}
                        onChange={() => toggle(version.sequence)}
                      />
                      <button
                        type="button"
                        className={styles.rowButton}
                        aria-pressed={isSelected}
                        onClick={() => setSelected([version.sequence])}
                      >
                        <span
                          className={styles.avatar}
                          data-kind={kind}
                          style={
                            kind === 'person'
                              ? { background: `oklch(0.5 0.1 ${hueOf(who)})` }
                              : undefined
                          }
                          aria-hidden="true"
                        >
                          {initialsOf(who)}
                        </span>
                        <span className={styles.rowText}>
                          <span className={styles.rowHead}>
                            <span className={styles.sequence}>{`v${version.sequence}`}</span>
                            <span className={styles.who}>{who}</span>
                            {kind !== 'person' && (
                              <span className={styles.tag}>
                                {kind === 'token' ? t('audit.actorToken') : t('audit.actorSystem')}
                              </span>
                            )}
                            {liveChannels && (
                              <span className={styles.live}>
                                {t('catalog.liveIn', { channels: liveChannels.join(', ') })}
                              </span>
                            )}
                          </span>
                          <span className={styles.summary}>
                            {describeSummary(version, names)}
                            {version.message ? ` · ${version.message}` : ''}
                            {version.merged_record === null
                              ? ''
                              : t('catalog.ofMergedRecord', {
                                  merged_record: version.merged_record
                                })}
                          </span>
                        </span>
                        <span className={styles.time}>{timeLabel(version.created_at)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {versions.isSuccess && total === 0 && !filtered && (
            <p className={styles.empty}>{t('catalog.thisRecordHasNoVersions')}</p>
          )}
          {versions.isSuccess && total === 0 && filtered && (
            <div className={styles.empty}>
              <p>{t('catalog.noVersionsMatch')}</p>
              <Button
                variant="outline"
                tone="neutral"
                size="sm"
                onClick={() => {
                  setSource(undefined);
                  setTyped('');
                  setField('');
                  restart();
                }}
              >
                {t('catalog.clearHistoryFilters')}
              </Button>
            </div>
          )}
          {pages > 1 && (
            <div className={styles.pager}>
              <Button
                variant="ghost"
                tone="neutral"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t('catalog.newer')}
              </Button>
              <span className={styles.muted}>{t('catalog.pageOf', { page, pages })}</span>
              <Button
                variant="ghost"
                tone="neutral"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                {t('catalog.older')}
              </Button>
            </div>
          )}
        </div>

        <section className={styles.detail} aria-label={t('catalog.versionDetails')}>
          {(live.data?.channels.length ?? 0) > 0 && (
            <ul className={styles.chips} aria-label={t('catalog.liveInChannels')}>
              {liveGroups.releases.map(group => (
                <li key={`${group.id}:${group.version}`} className={styles.chip} data-live="true">
                  {group.version === null
                    ? t('catalog.liveViaRelease', {
                        release: group.name,
                        channels: group.channels.join(', ')
                      })
                    : t('catalog.liveVersionViaRelease', {
                        sequence: group.version,
                        release: group.name,
                        channels: group.channels.join(', ')
                      })}
                </li>
              ))}
              {liveGroups.deliveries.map(({ version, channels: labels }) => (
                <li key={`delivery:${version}`} className={styles.chip} data-live="true">
                  {version === null
                    ? t('catalog.liveViaDelivery', { channel: labels.join(', ') })
                    : t('catalog.liveVersionViaDelivery', {
                        sequence: version,
                        channels: labels.join(', ')
                      })}
                </li>
              ))}
              {liveGroups.removed.map(label => (
                <li key={label} className={styles.chip}>
                  {t('catalog.noLongerLive', { channel: label })}
                </li>
              ))}
              {liveGroups.none.map(label => (
                <li key={label} className={styles.chip}>
                  {t('catalog.notReleasedYet', { channel: label })}
                </li>
              ))}
            </ul>
          )}
          {selected.length === 0 && (
            <p className={styles.nothing}>{t('catalog.selectAVersionToSee')}</p>
          )}
          {single !== undefined && (
            <>
              <div className={styles.detailHead}>
                <div className={styles.detailTitles}>
                  <h2 className={styles.detailTitle}>
                    {view === 'now'
                      ? t('catalog.versionComparedWithNow', { sequence: single })
                      : t('catalog.version2', { single })}
                  </h2>
                  {chosen && (
                    <span className={styles.muted}>
                      {whoOf(chosen)} · {relativeTime(chosen.created_at)}
                    </span>
                  )}
                </div>
                {shown && (
                  <span className={styles.muted}>
                    {t('catalog.changeCount', {
                      count: shown.changes.length
                    })}
                  </span>
                )}
                {ofThisRecord && (
                  <>
                    <fieldset aria-label={t('catalog.versionShows')} className={detailStyles.tabs}>
                      <button
                        type="button"
                        className={detailStyles.tab}
                        aria-pressed={view === 'now'}
                        onClick={() => setView('now')}
                      >
                        {t('catalog.comparedWithNow')}
                      </button>
                      <button
                        type="button"
                        className={detailStyles.tab}
                        aria-pressed={view === 'changed'}
                        onClick={() => setView('changed')}
                      >
                        {t('catalog.whatItChanged')}
                      </button>
                    </fieldset>
                    <Button
                      variant="outline"
                      tone="neutral"
                      onClick={() => void showVersion(single)}
                    >
                      {t('catalog.openVersionReadOnly', { sequence: single })}
                    </Button>
                  </>
                )}
                {canRestore(single) && (
                  <Button onClick={() => setRestoring({ sequence: single })}>
                    {t('catalog.restoreThisVersion')}
                  </Button>
                )}
              </div>
              {shown && (
                <ChangeGroups
                  changes={shown.changes}
                  filtered={filtered}
                  names={names}
                  canRestore={change => singleFrom > 0 && canRestoreChange(single)(change)}
                  onRestore={change => setRestoring({ sequence: singleFrom, change })}
                />
              )}
            </>
          )}
          {comparing && (
            <>
              <div className={styles.detailHead}>
                <div className={styles.detailTitles}>
                  <h2 className={styles.detailTitle}>
                    {t('catalog.versionComparedWithVersion', { from, to })}
                  </h2>
                </div>
                {comparison.data && (
                  <span className={styles.muted}>
                    {t('catalog.changeCount', {
                      count: comparison.data.changes.length
                    })}
                  </span>
                )}
                {canRestore(from) && (
                  <Button onClick={() => setRestoring({ sequence: from })}>
                    {t('catalog.restoreVersion', { from })}
                  </Button>
                )}
              </div>
              {comparison.data && (
                <ChangeGroups
                  changes={comparison.data.changes}
                  filtered={filtered}
                  names={names}
                  canRestore={canRestoreChange(from)}
                  onRestore={change => setRestoring({ sequence: from, change })}
                />
              )}
            </>
          )}
        </section>

        {dialog}
      </div>
    </>
  );
};
