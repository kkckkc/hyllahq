import type {
  Publication,
  PublicationOptions,
  PublicationTarget,
  Release
} from '@hyllahq/api-types/releasesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../channels/ChannelsPage.module.css';
import { channelsQuery } from '../channels/channelQueries';
import { useDeliveryMutations } from '../channels/deliveryQueries';
import { PAGE, Pagination } from '../channels/Pagination';
import { publicationError } from '../channels/releaseText';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type DotTone, StatusDot } from '../lib/StatusDot';
import releaseStyles from './Releases.module.css';
import { Pill } from '../lib/Pill';
import { usePlaceLabel } from './releaseQueries';
import { publicationStatus, STATE_TONES } from './releaseText';

const TARGET_TONES: Record<PublicationTarget['status'], DotTone> = {
  pending: 'info',
  queued: 'info',
  succeeded: 'good',
  failed: 'bad',
  skipped: 'idle',
  unchanged: 'idle'
};

const PublicationComparison = ({
  channel,
  id,
  revision
}: {
  channel: string;
  id: string;
  revision: number;
}) => {
  const workspace = useWorkspaceId();
  const [offset, setOffset] = useState(0);
  const comparison = useQuery({
    queryKey: ['release-comparison', workspace, channel, id, revision, offset],
    queryFn: () => api.releases.compare({ workspace, channel, id, offset, limit: PAGE })
  });
  return (
    <>
      {comparison.error && <p role="alert">{errorMessage(comparison.error)}</p>}
      {comparison.data?.previous_release_id === null && <p>{t('channels.publicationFirst')}</p>}
      {comparison.data?.rows.map(row => (
        <details key={row.entity_id}>
          <summary>
            {row.entity_id} · {t(`channels.publicationDiff_${row.kind}`)}
          </summary>
          {row.before && (
            <>
              <p>{t('channels.publicationPreviousValues')}</p>
              <pre>{JSON.stringify(row.before, null, 2)}</pre>
            </>
          )}
          {row.after && (
            <>
              <p>{t('channels.publicationCurrentValues')}</p>
              <pre>{JSON.stringify(row.after, null, 2)}</pre>
            </>
          )}
        </details>
      ))}
      <Pagination offset={offset} total={comparison.data?.total ?? 0} onChange={setOffset} />
    </>
  );
};

/** What a target that holds nothing yet is about to be sent. */
const FirstReleaseNote = ({
  target,
  options
}: {
  target: PublicationTarget;
  options: PublicationOptions;
}) => (
  <p>
    {t(
      options.first_release === 'everything'
        ? 'channels.publicationFirstEverything'
        : 'channels.publicationFirstSelection',
      { target: target.name }
    )}
  </p>
);

/** How many products go to the channel, and what became of the others. */
const productsNote = ({
  selected,
  in_assortment,
  excluded,
  blocked,
  sendable
}: NonNullable<Publication['counts']>) =>
  [
    t('releases.planProducts', { count: selected, sendable: format().number(sendable) }),
    ...(blocked > 0 ? [t('releases.stepBlocked', { count: blocked })] : []),
    ...(excluded > 0 ? [t('releases.stepExcluded', { count: excluded })] : []),
    ...(selected > in_assortment
      ? [t('releases.planOutside', { count: selected - in_assortment })]
      : [])
  ].join(' · ');

const TargetEffect = ({
  target: { records, unchanged, removed, held_after },
  action
}: {
  target: PublicationTarget;
  action: PublicationOptions['action'];
}) => {
  // What is null was not counted
  const details = [
    ...(unchanged ? [t('releases.planUnchanged', { count: unchanged })] : []),
    ...(removed && action === 'send' ? [t('releases.planRemoves', { count: removed })] : []),
    ...(held_after === null ? [] : [t('releases.planHeldAfter', { count: held_after })])
  ];
  return (
    <>
      {action === 'remove'
        ? t('releases.planTakesOff', { count: removed ?? 0 })
        : t('releases.planSends', { count: records })}
      {details.length > 0 && <div className={releaseStyles.hint}>{details.join(' · ')}</div>}
    </>
  );
};

type Planned = Release & { publication: Publication };

type State = Publication['state'] | null;

/** A channel, with its own state when that is not the one of the release. */
const PlaceCell = ({ plan, state }: { plan: Planned; state: State }) => {
  const { publication } = plan;
  return (
    <TableCell>
      {usePlaceLabel()(plan)}{' '}
      {publication.state !== state && (
        <Pill tone={STATE_TONES[publication.state]}>{publicationStatus(publication.state)}</Pill>
      )}
      {publication.counts !== null && (
        <div className={releaseStyles.hint}>{productsNote(publication.counts)}</div>
      )}
    </TableCell>
  );
};

const TargetRow = ({
  plan,
  target,
  state
}: {
  plan: Planned;
  target: PublicationTarget;
  state: State;
}) => {
  const { channel, rollback, publication } = plan;
  const { download } = useDeliveryMutations(useWorkspaceId(), channel);
  return (
    <TableRow>
      <TableCell>
        <StatusDot tone={TARGET_TONES[target.status]} />
        {target.name}
        <div className={releaseStyles.hint}>
          {[
            [target.format.toUpperCase(), target.destination === 'file' ? '' : target.destination]
              .join(' ')
              .trim(),
            ...(target.complete ? [t('channels.publicationComplete')] : [])
          ].join(' · ')}
        </div>
      </TableCell>
      <PlaceCell plan={plan} state={state} />
      <TableCell>
        <TargetEffect target={target} action={publication.options.action} />
      </TableCell>
      <TableCell>
        {t(`channels.publicationTarget_${target.status}`)}
        {target.problem !== null && (
          <p className={styles.muted}>
            {t(`releases.problem_${target.problem}`, {
              attributes: format().list(target.missing_sources)
            })}
          </p>
        )}
        {target.status === 'succeeded' && target.run_id && target.destination === 'file' && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => download.mutate({ id: target.id, run: target.run_id! })}
          >
            {t(rollback ? 'channels.rollbackDownload' : 'channels.downloadDelivery')}
          </Button>
        )}
        {download.error && <p role="alert">{errorMessage(download.error)}</p>}
      </TableCell>
    </TableRow>
  );
};

/** What else there is to know of a channel, above the table of all of them. */
const ChannelNotes = ({
  plan,
  label,
  error,
  paused
}: {
  plan: Planned;
  label: string;
  error: string | null;
  paused: boolean;
}) => {
  const { state, options, targets } = plan.publication;
  const isWaiting =
    paused &&
    (state === 'scheduled' || state === 'publishing') &&
    targets.some(target => target.status === 'pending');
  return (
    <>
      {isWaiting && (
        <p>
          {label}: {t('releases.channelPaused')}
        </p>
      )}
      {error !== null && (
        <p role="alert">
          {label}: {publicationError(error)}
        </p>
      )}
      {state === 'checked' &&
        options.action === 'send' &&
        targets
          .filter(target => target.first && target.status === 'pending')
          .map(target => <FirstReleaseNote key={target.id} target={target} options={options} />)}
    </>
  );
};

/** Compares a channel with the release before it. */
const Comparison = ({ plan, label }: { plan: Planned; label: string }) => {
  const [isShown, setShown] = useState(false);
  return (
    <div>
      <Button variant="outline" tone="neutral" size="sm" onClick={() => setShown(!isShown)}>
        {label}: {t('channels.publicationComparison')}
      </Button>
      {isShown && (
        <PublicationComparison
          channel={plan.channel}
          id={plan.id}
          revision={plan.publication.revision}
        />
      )}
    </div>
  );
};

/** What a release does at each of its targets in all channels, and how far each has come. */
export const ReleasePlan = ({
  plans,
  state,
  errors,
  comparable
}: {
  plans: readonly Planned[];
  /** How far the release as a whole has come */
  state: State;
  /** Why each channel stopped, when that is not so for all of them */
  errors: readonly (string | null)[];
  /** Whether it can only be compared with the release before it, not with what each target held */
  comparable: boolean;
}) => {
  const channels = useQuery(channelsQuery(useWorkspaceId()));
  const placeLabel = usePlaceLabel();
  return (
    <section aria-labelledby="release-plan" className={releaseStyles.panel}>
      <h2 id="release-plan">{t('releases.plan')}</h2>
      {plans.map((plan, index) => (
        <ChannelNotes
          key={plan.id}
          plan={plan}
          label={placeLabel(plan)}
          error={errors[index] ?? null}
          paused={
            channels.data?.some(({ code, paused }) => code === plan.channel && paused !== null) ??
            false
          }
        />
      ))}
      <div className={releaseStyles.flush}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('releases.target')}</TableHead>
              <TableHead>{t('common.channel')}</TableHead>
              <TableHead>{t('releases.planEffect')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plans.flatMap(plan =>
              plan.publication.targets.length === 0
                ? [
                    // Not checked yet
                    <TableRow key={plan.id}>
                      <TableCell>–</TableCell>
                      <PlaceCell plan={plan} state={state} />
                      <TableCell>–</TableCell>
                      <TableCell>–</TableCell>
                    </TableRow>
                  ]
                : plan.publication.targets.map(target => (
                    <TargetRow
                      key={`${plan.id} ${target.id}`}
                      plan={plan}
                      target={target}
                      state={state}
                    />
                  ))
            )}
          </TableBody>
        </Table>
      </div>
      {comparable &&
        plans
          .filter(
            ({ captured_at, rollback, publication }) =>
              captured_at !== null && !rollback && publication.options.action === 'send'
          )
          .map(plan => <Comparison key={plan.id} plan={plan} label={placeLabel(plan)} />)}
    </section>
  );
};
