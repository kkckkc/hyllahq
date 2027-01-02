import type { PublicationOptions, Release } from '@hyllahq/api-types/releasesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { useCan, useCurrentWorkspace } from '../auth/workspaceAccess';
import { ReleaseCriteriaPanel } from '../channels/ReleaseCriteria';
import { publicationError } from '../channels/releaseText';
import { useCriteria } from '../criteria/useCriteria';
import { format, t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { useChannelTargets } from '../targets/targetQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CopyReleaseDialog } from './CopyReleaseDialog';
import { ReleaseBlockers } from './ReleaseBlockers';
import { ReleaseChanges } from './ReleaseChanges';
import { ReleasePlan } from './ReleasePlan';
import { optionsComplete, ReleaseOptionsFields } from './ReleaseOptionsFields';
import styles from './Releases.module.css';
import {
  releaseCriteriaQuery,
  releaseQuery,
  useCheckRelease,
  usePlaceLabel,
  useReleaseAction,
  useTargetMatches
} from './releaseQueries';
import {
  canCancel,
  canRetry,
  placeOfTargets,
  releaseErrors,
  releaseName,
  releaseNumber,
  releaseStatus,
  releaseTone,
  timingLabel
} from './releaseText';
import { ReleaseBreadcrumb } from './ReleaseBreadcrumb';
import { ReleaseSignOff } from './ReleaseSignOff';
import { RollbackRelease } from './RollbackRelease';
import { RollbackDetails } from './RollbackReport';

type Planned = WorkspaceRelease & {
  state: NonNullable<WorkspaceRelease['state']>;
  options: PublicationOptions;
  entity_type_id: string;
};

const RolledBackLink = ({ id, number }: NonNullable<WorkspaceRelease['rolled_back_by']>) => (
  <Link
    to="/$workspace/releases/$id"
    params={{ workspace: useWorkspaceId(), id }}
    className={styles.link}
  >
    {t('releases.undoneBy', { release: releaseNumber(number) })}
  </Link>
);

const ReleaseHeader = ({
  release,
  children
}: {
  release: WorkspaceRelease;
  children?: ReactNode;
}) => {
  const { options, published_at, created_at, created_by_name, rolled_back_by } = release;
  const about = [
    ...(published_at !== null
      ? [t('channels.publicationSentAt', { date: format().dateTime(published_at) })]
      : options !== null
        ? [timingLabel(options)]
        : []),
    created_by_name === null
      ? t('releases.createdAt', { date: format().dateTime(created_at) })
      : t('releases.createdAtBy', {
          date: format().dateTime(created_at),
          user: created_by_name
        })
  ];
  const number = releaseNumber(release.number);
  return (
    <>
      <ReleaseBreadcrumb page={number} />
      <PageHeader
        eyebrow={`${t('releases.release')} ${number}`}
        title={releaseName(release)}
        badge={
          <span role="status">
            <Pill tone={releaseTone(release)}>{releaseStatus(release)}</Pill>
          </span>
        }
        subtitle={about.join(' · ')}
      >
        {children}
      </PageHeader>
      {rolled_back_by !== null && (
        <p className={styles.notice}>
          <RolledBackLink {...rolled_back_by} />
        </p>
      )}
    </>
  );
};

type ReleaseTab = 'overview' | 'settings';
type TabProps = { tab: ReleaseTab; onTabChange: (tab: ReleaseTab) => void };

const PlannedRelease = ({ release, tab, onTabChange }: TabProps & { release: Planned }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const [draft, setDraft] = useState(release.options);
  const [copying, setCopying] = useState(false);
  const currentUser = useQuery(currentUserQuery);
  const currentWorkspace = useCurrentWorkspace();
  const canEdit = useCan('schema.edit');
  const mayApprove = useCan('data.approve');
  const ownsRelease = currentUser.data?.id === release.created_by;
  const plans = release.channels.flatMap(channel =>
    channel.publication ? [{ ...channel, publication: channel.publication }] : []
  );
  const targets = plans.flatMap(({ publication }) => publication.targets);
  const editable =
    canEdit &&
    ownsRelease &&
    plans.every(plan => plan.captured_at === null) &&
    ['checked', 'blocked', 'failed', 'waiting_reviews'].includes(release.state);

  const available = useChannelTargets({ enabled: editable });
  const known = new Set(available.channels.flatMap(one => one.targets.map(target => target.id)));
  // One that was deleted since cannot be left out by hand, as it is not listed
  const options = available.loaded
    ? { ...draft, targets: draft.targets.filter(id => known.has(id)) }
    : draft;
  const own = placeOfTargets(available, options.targets, release.channels[0]!);
  const versioned = { id: release.id, version: String(release.revision) };
  const made = useQuery({ ...releaseCriteriaQuery(workspace, versioned), enabled: editable });
  const source = made.data?.criteria;
  const criteria = useCriteria({
    of: release.id,
    filter: source?.kind === 'search' ? source.record_filter : null,
    own
  });
  const edited = criteria.draft !== null;
  const { entity_type_id } = release;
  const matches = useTargetMatches(
    editable && edited && !criteria.unfinished
      ? { entity_type_id, record_filter: criteria.counted }
      : null,
    options.targets
  );
  const check = useCheckRelease();
  const action = useReleaseAction(release.id);
  const pending = check.isPending || action.isPending;
  const act = (command: Parameters<typeof action.mutate>[0]['command']) => {
    check.reset();
    action.mutate({ command, revision: release.revision });
  };
  const checkAgain = () => {
    action.reset();
    check.mutate(
      {
        id: release.id,
        revision: release.revision,
        options,
        ...(edited ? { selection: { entity_type_id, record_filter: criteria.filter } } : {})
      },
      {
        onSuccess: ({ options: saved }) => {
          // The server can order the targets in another way
          if (saved) setDraft(saved);
          criteria.undo?.();
        }
      }
    );
  };

  const changed = edited || JSON.stringify(options) !== JSON.stringify(release.options);
  const errors = releaseErrors(release.channels);
  const failure = check.error ?? action.error ?? matches.error;
  const pendingReviews = Math.max(0, ...plans.map(plan => plan.publication.pending_reviews));
  const figure = (label: string, value: number | null, tone?: 'warn') => (
    <div className={styles.stat}>
      <dt>{label}</dt>
      <dd data-tone={tone}>{value === null ? '–' : format().number(value)}</dd>
    </div>
  );
  // What a rollback sends follows from the release it undoes
  const hasSettings = editable || !release.rollback;
  const overview = (
    <>
      {!release.rollback && (
        <dl className={styles.stats}>
          {figure(t('common.products'), release.products)}
          {figure(t('releases.changed'), release.changed_products)}
          {figure(
            t('releases.blocked'),
            release.blocked_products,
            release.blocked_products > 0 ? 'warn' : undefined
          )}
          {figure(t('common.channels'), new Set(plans.map(plan => plan.channel)).size)}
        </dl>
      )}
      <div className={styles.beside}>
        <ReleasePlan
          plans={plans}
          state={release.state}
          errors={errors.own}
          comparable={release.changed_products === null}
        />
        <ReleaseSignOff release={release} />
      </div>
      {release.rollback && <RollbackDetails release={release} />}
      {!release.rollback && (
        <>
          <ReleaseBlockers
            release={release}
            exclusions={options.exclusions}
            onExclude={
              editable
                ? (product, _title, excluded) =>
                    setDraft({
                      ...options,
                      exclusions: excluded
                        ? [...options.exclusions, product]
                        : options.exclusions.filter(id => id !== product)
                    })
                : undefined
            }
          />
          <ReleaseChanges release={release} />
        </>
      )}
    </>
  );
  return (
    <>
      <ReleaseHeader release={release}>
        {canEdit && canCancel(release) && (
          <Button tone="neutral" disabled={pending} onClick={() => act('cancel')}>
            {t('channels.publicationCancel')}
          </Button>
        )}
        <RollbackRelease release={release} />
        {canEdit && !release.rollback && (
          <Button tone="neutral" onClick={() => setCopying(true)}>
            {t('releases.copy')}
          </Button>
        )}
        {editable && (
          <Button
            tone="neutral"
            disabled={pending || !optionsComplete(options) || criteria.unfinished}
            onClick={checkAgain}
          >
            {t('readiness.checkAgain')}
          </Button>
        )}
        {editable && release.state === 'checked' && (
          <Button
            disabled={
              pending ||
              changed ||
              plans.some(({ publication }) => publication.error === 'target_changed') ||
              (!targets.some(target => target.records > 0) &&
                release.options.timing.mode !== 'after_reviews')
            }
            onClick={() => act('confirm')}
          >
            {t('channels.publicationConfirm')}
          </Button>
        )}
        {release.state === 'waiting_approval' &&
          mayApprove &&
          !ownsRelease &&
          release.approval_role !== null &&
          currentWorkspace?.roles.includes(release.approval_role) && (
            <Button disabled={pending} onClick={() => act('approve')}>
              {t('channels.publicationApprove')}
            </Button>
          )}
        {canEdit && canRetry(release) && (
          <Button disabled={pending} onClick={() => act('retry')}>
            {t('releases.retry')}
          </Button>
        )}
      </ReleaseHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {errors.shared !== null && <p role="alert">{publicationError(errors.shared)}</p>}
      {editable && changed && <p className={styles.notice}>{t('releases.unchecked')}</p>}
      {release.options.action === 'remove' && <p>{t('channels.publicationRemoves')}</p>}
      {pendingReviews > 0 && (
        <p>{t('channels.publicationReviewCount', { count: pendingReviews })}</p>
      )}
      {hasSettings ? (
        <Tabs
          value={tab}
          onValueChange={value => onTabChange(value === 'settings' ? 'settings' : 'overview')}
        >
          <TabsList aria-label={releaseName(release)} activateOnFocus={false}>
            <Tab value="overview">{t('channels.tabOverview')}</Tab>
            <Tab value="settings">{t('common.settings')}</Tab>
          </TabsList>
          <TabsPanel value="overview" className={styles.tab}>
            {overview}
          </TabsPanel>
          <TabsPanel value="settings" className={styles.tab}>
            <div className={styles.settings}>
              {editable && (
                <section aria-label={t('common.settings')} className={styles.panel}>
                  <h2>{t('common.settings')}</h2>
                  <ReleaseOptionsFields
                    available={available}
                    previews={edited ? matches.data : undefined}
                    options={options}
                    onChange={setDraft}
                  />
                </section>
              )}
              {!release.rollback && (
                <div className={styles.panel}>
                  <ReleaseCriteriaPanel
                    release={versioned}
                    own={own}
                    edited={editable ? { criteria, targets: options.targets } : undefined}
                  />
                </div>
              )}
            </div>
          </TabsPanel>
        </Tabs>
      ) : (
        overview
      )}
      {copying && (
        <CopyReleaseDialog
          release={release}
          onCreated={({ id }) =>
            void navigate({ to: '/$workspace/releases/$id', params: { workspace, id } })
          }
          onClose={() => setCopying(false)}
        />
      )}
    </>
  );
};

/** What came of a snapshot, which nothing was planned for. */
const SnapshotRelease = ({ release, part }: { release: WorkspaceRelease; part: Release }) => {
  const placeLabel = usePlaceLabel();
  return (
    <>
      <ReleaseHeader release={release}>
        <RollbackRelease release={release} />
      </ReleaseHeader>
      <section className={styles.panel} aria-label={placeLabel(part)}>
        <p>{[placeLabel(part), t('channels.releaseSnapshot')].join(' · ')}</p>
        {part.error && <p role="alert">{part.error}</p>}
        {part.captured_at !== null && (
          <p>
            {t('channels.releaseCapturedAt')}: {format().dateTime(part.captured_at)}
            {part.records !== null &&
              ` · ${t('channels.deliveryRecords')}: ${format().number(part.records)}`}
            {part.excluded_products !== null &&
              part.excluded_products > 0 &&
              ` · ${t('channels.releaseExcluded', { count: part.excluded_products })}`}
          </p>
        )}
        {!part.rollback && (
          <ReleaseCriteriaPanel release={{ id: release.id, version: part.status }} />
        )}
      </section>
    </>
  );
};

/** A release with all its channels: what it holds, how far it has come, and what can be done with it. */
export const ReleasePage = ({ id, ...tabs }: TabProps & { id: string }) => {
  const { data: release, error } = useQuery(releaseQuery(useWorkspaceId(), id));
  if (!release) {
    return <div className={styles.page}>{error && <p role="alert">{errorMessage(error)}</p>}</div>;
  }
  const { state, options, entity_type_id, channels } = release;
  return (
    <div className={styles.page}>
      {state === null || options === null || entity_type_id === null ? (
        <SnapshotRelease release={release} part={channels[0]!} />
      ) : (
        <PlannedRelease release={{ ...release, state, options, entity_type_id }} {...tabs} />
      )}
    </div>
  );
};
