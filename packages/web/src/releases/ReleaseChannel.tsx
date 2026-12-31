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
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../channels/ChannelsPage.module.css';
import { channelsQuery } from '../channels/channelQueries';
import { useDeliveryMutations } from '../channels/deliveryQueries';
import { PAGE, Pagination } from '../channels/Pagination';
import { publicationError } from '../channels/releaseText';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import releaseStyles from './Releases.module.css';
import { publicationStatus } from './releaseText';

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
      <h4>{t('channels.publicationComparison')}</h4>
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

/** A count of the plan; nothing for plans from before it was counted. */
const count = (value: number | null) => (value === null ? '–' : format().number(value));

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

/** How many of the products of a release are left after each step on the way to the channel. */
const Steps = ({ counts }: { counts: NonNullable<Publication['counts']> }) => {
  const { selected, in_assortment, excluded, blocked, sendable } = counts;
  return (
    <ol className={releaseStyles.steps} aria-label={t('releases.steps')}>
      <li>{t('releases.stepSelected', { count: selected })}</li>
      <li>{t('releases.stepAssortment', { count: in_assortment })}</li>
      <li>
        {[
          t('releases.stepPassed', { count: sendable }),
          ...(blocked > 0 ? [t('releases.stepBlocked', { count: blocked })] : []),
          ...(excluded > 0 ? [t('releases.stepExcluded', { count: excluded })] : [])
        ].join(', ')}
      </li>
    </ol>
  );
};

/** What a release holds for one channel and locale, and how far each of its targets has come. */
export const ReleaseChannel = ({
  release,
  label,
  state,
  error,
  comparable
}: {
  release: Release & { publication: Publication };
  label: string;
  /** How far the release as a whole has come */
  state: Publication['state'] | null;
  /** Why this channel stopped, when that is not so for all of them */
  error: string | null;
  /** Whether it can only be compared with the release before it, not with what each target held */
  comparable: boolean;
}) => {
  const workspace = useWorkspaceId();
  const plan = release.publication;
  const channels = useQuery(channelsQuery(workspace));
  const isWaiting =
    (plan.state === 'scheduled' || plan.state === 'publishing') &&
    plan.targets.some(target => target.status === 'pending') &&
    channels.data?.some(({ code, paused }) => code === release.channel && paused !== null);
  const heading = useId();
  const [showComparison, setShowComparison] = useState(false);
  const { download } = useDeliveryMutations(workspace, release.channel);
  return (
    <section aria-labelledby={heading} className={styles.releases}>
      <h3 id={heading}>{label}</h3>
      {plan.state !== state && <p>{publicationStatus(plan.state)}</p>}
      {plan.counts !== null && <Steps counts={plan.counts} />}
      {isWaiting && <p>{t('releases.channelPaused')}</p>}
      {error !== null && <p role="alert">{publicationError(error)}</p>}
      {download.error && <p role="alert">{errorMessage(download.error)}</p>}
      {plan.state === 'checked' &&
        plan.options.action === 'send' &&
        plan.targets
          .filter(target => target.first && target.status === 'pending')
          .map(target => (
            <FirstReleaseNote key={target.id} target={target} options={plan.options} />
          ))}
      {plan.targets.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('channels.publicationTargets')}</TableHead>
              <TableHead>{t('channels.publicationSent')}</TableHead>
              {!release.rollback && (
                <>
                  <TableHead>{t('channels.publicationUnchanged')}</TableHead>
                  <TableHead>{t('channels.publicationRemoved')}</TableHead>
                  <TableHead>{t('channels.publicationHeldAfter')}</TableHead>
                </>
              )}
              <TableHead>{t('common.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {plan.targets.map(target => (
              <TableRow key={target.id}>
                <TableCell>
                  {target.name} · {target.format.toUpperCase()}{' '}
                  {target.destination === 'file' ? '' : target.destination}
                  {target.complete && (
                    <span className={styles.muted}> · {t('channels.publicationComplete')}</span>
                  )}
                </TableCell>
                <TableCell>
                  {format().number(plan.options.action === 'remove' ? 0 : target.records)}
                </TableCell>
                {!release.rollback && (
                  <>
                    <TableCell>{count(target.unchanged)}</TableCell>
                    <TableCell>{count(target.removed)}</TableCell>
                    <TableCell>{count(target.held_after)}</TableCell>
                  </>
                )}
                <TableCell>
                  {t(`channels.publicationTarget_${target.status}`)}
                  {target.problem !== null && (
                    <p className={styles.muted}>
                      {t(`releases.problem_${target.problem}`, {
                        attributes: format().list(target.missing_sources)
                      })}
                    </p>
                  )}
                  {target.status === 'succeeded' &&
                    target.run_id &&
                    target.destination === 'file' && (
                      <Button
                        variant="ghost"
                        onClick={() => download.mutate({ id: target.id, run: target.run_id! })}
                      >
                        {t(
                          release.rollback
                            ? 'channels.rollbackDownload'
                            : 'channels.downloadDelivery'
                        )}
                      </Button>
                    )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {comparable &&
        release.captured_at !== null &&
        !release.rollback &&
        plan.options.action === 'send' && (
          <div>
            <Button variant="ghost" onClick={() => setShowComparison(!showComparison)}>
              {t('channels.publicationComparison')}
            </Button>
          </div>
        )}
      {showComparison && (
        <PublicationComparison channel={release.channel} id={release.id} revision={plan.revision} />
      )}
    </section>
  );
};
