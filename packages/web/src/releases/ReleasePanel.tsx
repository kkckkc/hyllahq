import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { useCan, useCurrentWorkspace } from '../auth/workspaceAccess';
import { Pagination } from '../channels/Pagination';
import { ReleaseCriteriaPanel } from '../channels/ReleaseCriteria';
import { publicationError } from '../channels/releaseText';
import { useCriteria } from '../criteria/useCriteria';
import { format, t } from '../i18n/i18n';
import { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CopyReleaseDialog } from './CopyReleaseDialog';
import { issueReason } from './issueReason';
import { ReleaseChannel } from './ReleaseChannel';
import { optionsComplete, ReleaseOptionsFields } from './ReleaseOptionsFields';
import {
  releaseCriteriaQuery,
  releaseIssuesQuery,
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
  publicationStatus,
  releaseErrors,
  releaseTitle,
  timingLabel
} from './releaseText';

type Planned = WorkspaceRelease & {
  state: NonNullable<WorkspaceRelease['state']>;
  options: PublicationOptions;
  entity_type_id: string;
};

const PlannedPanel = ({
  release,
  onCopied
}: {
  release: Planned;
  onCopied: (release: WorkspaceRelease) => void;
}) => {
  const workspace = useWorkspaceId();
  const placeLabel = usePlaceLabel();
  const [offset, setOffset] = useState(0);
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
  const report = useQuery(releaseIssuesQuery(workspace, release.id, release.revision, offset));
  const check = useCheckRelease();
  const action = useReleaseAction(release.id);
  const pending = check.isPending || action.isPending;
  const act = (command: Parameters<typeof action.mutate>[0]['command']) => {
    check.reset();
    action.mutate({ command, revision: release.revision }, { onSuccess: () => setOffset(0) });
  };

  const changed = edited || JSON.stringify(options) !== JSON.stringify(release.options);
  const errors = releaseErrors(release.channels);
  const failure = check.error ?? action.error ?? report.error ?? matches.error;
  const pendingReviews = Math.max(0, ...plans.map(plan => plan.publication.pending_reviews));
  return (
    <>
      <h3>{releaseTitle(release)}</h3>
      <p role="status">{publicationStatus(release.state)}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {errors.shared !== null && <p role="alert">{publicationError(errors.shared)}</p>}
      <p>
        {[
          timingLabel(release.options),
          ...(release.products === null
            ? []
            : [t('releases.products', { count: release.products })])
        ].join(' · ')}
      </p>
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
        <ReleaseCriteriaPanel
          release={versioned}
          own={own}
          edited={editable ? criteria : undefined}
        />
      )}
      {release.options.action === 'remove' && <p>{t('channels.publicationRemoves')}</p>}
      {plans.map((plan, index) => (
        <ReleaseChannel
          key={plan.id}
          release={plan}
          label={placeLabel(plan)}
          state={release.state}
          error={errors.own[index] ?? null}
        />
      ))}
      {report.data && report.data.issues.length > 0 && (
        <>
          <h3>{t('readiness.issues')}</h3>
          <ul>
            {report.data.issues.map(issue => (
              <li key={JSON.stringify(issue)}>
                <Link
                  to="/$workspace/catalog/$entityTypeId/$entityId"
                  params={{ workspace, entityTypeId: entity_type_id, entityId: issue.entity_id }}
                >
                  {report.data?.titles[issue.entity_id] ??
                    report.data?.titles[issue.product_id] ??
                    issue.entity_id}
                </Link>
                {[
                  '',
                  issueReason(issue),
                  ...(plans.length > 1 ? [placeLabel(issue)] : []),
                  ...targets
                    .filter(target => target.id === issue.target_id)
                    .map(target => target.name)
                ].join(' · ')}
                {editable && (
                  <label>
                    <input
                      type="checkbox"
                      checked={options.exclusions.includes(issue.product_id)}
                      onChange={event =>
                        setDraft({
                          ...options,
                          exclusions: event.target.checked
                            ? [...options.exclusions, issue.product_id]
                            : options.exclusions.filter(id => id !== issue.product_id)
                        })
                      }
                    />
                    {t('channels.publicationExclude')}
                  </label>
                )}
              </li>
            ))}
          </ul>
          <Pagination offset={offset} total={report.data.total} onChange={setOffset} />
        </>
      )}
      {editable && (
        <>
          <ReleaseOptionsFields
            available={available}
            previews={edited ? matches.data : undefined}
            options={options}
            onChange={setDraft}
          />
          <Button
            variant="ghost"
            disabled={pending || !optionsComplete(options) || criteria.unfinished}
            onClick={() => {
              action.reset();
              check.mutate(
                {
                  id: release.id,
                  revision: release.revision,
                  options,
                  ...(edited
                    ? { selection: { entity_type_id, record_filter: criteria.filter } }
                    : {})
                },
                {
                  onSuccess: ({ options: saved }) => {
                    setOffset(0);
                    // The server can order the targets in another way
                    if (saved) setDraft(saved);
                    criteria.undo?.();
                  }
                }
              );
            }}
          >
            {t('readiness.checkAgain')}
          </Button>
        </>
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
      {canEdit && canCancel(release) && (
        <Button variant="ghost" disabled={pending} onClick={() => act('cancel')}>
          {t('channels.publicationCancel')}
        </Button>
      )}
      {canEdit && !release.rollback && (
        <Button variant="ghost" onClick={() => setCopying(true)}>
          {t('releases.copy')}
        </Button>
      )}
      {copying && (
        <CopyReleaseDialog
          release={release}
          onCreated={copy => {
            setCopying(false);
            onCopied(copy);
          }}
          onClose={() => setCopying(false)}
        />
      )}
    </>
  );
};

/** A release with all its channels: how far it has come, and what can be done with it. */
export const ReleasePanel = ({
  id,
  onCopied
}: {
  id: string;
  /** Called with the release that was made from this one */
  onCopied: (release: WorkspaceRelease) => void;
}) => {
  const release = useQuery(releaseQuery(useWorkspaceId(), id));
  if (!release.data) {
    return release.error && <p role="alert">{errorMessage(release.error)}</p>;
  }
  const { state, options, entity_type_id } = release.data;
  if (state === null || options === null || entity_type_id === null) return null;
  return (
    <PlannedPanel
      release={{ ...release.data, state, options, entity_type_id }}
      onCopied={onCopied}
    />
  );
};
