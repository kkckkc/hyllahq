import type { PublicationOptions, Release } from '@hyllahq/api-types/releasesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { useCan, useCurrentWorkspace } from '../auth/workspaceAccess';
import overview from '../channels/ChannelOverview.module.css';
import { ReleaseCriteriaPanel } from '../channels/ReleaseCriteria';
import { publicationError } from '../channels/releaseText';
import { useCriteria } from '../criteria/useCriteria';
import { format, t } from '../i18n/i18n';
import { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CopyReleaseDialog } from './CopyReleaseDialog';
import { ReleaseBlockers } from './ReleaseBlockers';
import { ReleaseChanges } from './ReleaseChanges';
import { ReleaseChannel } from './ReleaseChannel';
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
  releaseStatus,
  releaseTitle,
  timingLabel
} from './releaseText';
import { RollbackRelease } from './RollbackRelease';
import { RollbackDetails } from './RollbackReport';

type Planned = WorkspaceRelease & {
  state: NonNullable<WorkspaceRelease['state']>;
  options: PublicationOptions;
  entity_type_id: string;
};

const ReleaseHeader = ({
  release,
  children
}: {
  release: WorkspaceRelease;
  children?: ReactNode;
}) => {
  const workspace = useWorkspaceId();
  return (
    <PageHeader
      eyebrow={
        <nav aria-label={t('catalog.breadcrumb')} className={overview.breadcrumb}>
          <Link to="/$workspace/releases" params={{ workspace }} search={{}}>
            {t('channels.releases')}
          </Link>
        </nav>
      }
      title={releaseTitle(release)}
      subtitle={
        <>
          <span role="status">{releaseStatus(release)}</span>
          {release.options !== null && ` · ${timingLabel(release.options)}`}
        </>
      }
    >
      {children}
    </PageHeader>
  );
};

const PlannedRelease = ({ release }: { release: Planned }) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const placeLabel = usePlaceLabel();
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

  const available = useChannelTargets(editable);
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
  const figure = (label: string, value: number | null) => (
    <div className={overview.tile}>
      <dt>{label}</dt>
      <dd>{value === null ? '–' : format().number(value)}</dd>
    </div>
  );
  return (
    <>
      <ReleaseHeader release={release}>
        {canEdit && canCancel(release) && (
          <Button variant="ghost" disabled={pending} onClick={() => act('cancel')}>
            {t('channels.publicationCancel')}
          </Button>
        )}
        <RollbackRelease release={release} />
        {canEdit && !release.rollback && (
          <Button variant="ghost" onClick={() => setCopying(true)}>
            {t('releases.copy')}
          </Button>
        )}
        {editable && (
          <Button
            variant="outline"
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
      {editable && changed && <p>{t('releases.unchecked')}</p>}
      {release.options.action === 'remove' && <p>{t('channels.publicationRemoves')}</p>}
      {release.published_at !== null && (
        <p>{t('channels.publicationSentAt', { date: format().dateTime(release.published_at) })}</p>
      )}
      {pendingReviews > 0 && (
        <p>{t('channels.publicationReviewCount', { count: pendingReviews })}</p>
      )}
      {release.approval_role && (
        <p>
          {t('channels.publicationRole', { role: release.approval_label ?? release.approval_role })}
        </p>
      )}
      {release.approved_by && release.approved_at && (
        <p>
          {t('channels.publicationApprovedBy', {
            user: release.approved_name ?? release.approved_by,
            date: format().dateTime(release.approved_at)
          })}
        </p>
      )}
      {!release.rollback && (
        <dl className={overview.tiles}>
          {figure(t('common.products'), release.products)}
          {figure(t('releases.changed'), release.changed_products)}
          {figure(t('releases.blocked'), release.blocked_products)}
        </dl>
      )}
      <section aria-labelledby="release-plan" className={styles.panel}>
        <h2 id="release-plan">{t('releases.plan')}</h2>
        {plans.map((plan, index) => (
          <ReleaseChannel
            key={plan.id}
            release={plan}
            label={placeLabel(plan)}
            state={release.state}
            error={errors.own[index] ?? null}
            comparable={release.changed_products === null}
          />
        ))}
      </section>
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
          <div className={styles.panel}>
            <ReleaseCriteriaPanel
              release={versioned}
              own={own}
              edited={editable ? criteria : undefined}
            />
          </div>
        </>
      )}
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
export const ReleasePage = ({ id }: { id: string }) => {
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
        <PlannedRelease release={{ ...release, state, options, entity_type_id }} />
      )}
    </div>
  );
};
