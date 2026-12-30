import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { currentReleasesQuery } from '../releases/releaseQueries';
import { releaseNumber, releaseTime } from '../releases/releaseText';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Targets.module.css';
import { isPaused } from './targetText';

/** The release that comes next in the language of a target. */
const NextRelease = ({ target: { channel, locale } }: { target: DeliveryTarget }) => {
  const workspace = useWorkspaceId();
  const canReadReleases = useCan('data.view');
  const current = useQuery({
    ...currentReleasesQuery(workspace, channel),
    enabled: canReadReleases
  });
  const next = current.data?.next.find(release => release.locale === locale);
  if (next === undefined) return <span className={styles.muted}>{t('targets.nextRelease')}</span>;
  return (
    <>
      <Link to="/$workspace/releases/$id" params={{ workspace, id: next.release.id }}>
        {releaseNumber(next.release.number)}
      </Link>
      {' · '}
      {releaseTime({
        state: next.publication?.state ?? null,
        published_at: next.published_at,
        options: next.publication?.options ?? null,
        created_at: next.created_at
      })}
    </>
  );
};

/** When a target is sent something again, or that it is not. */
export const NextDelivery = ({ channel, target }: { channel: Channel; target: DeliveryTarget }) => {
  if (channel.paused !== null || isPaused(target)) {
    return (
      <Pill tone="warn">
        {channel.paused === null ? t('recurring.paused') : t('channels.deliveryReason_paused')}
      </Pill>
    );
  }
  if (target.follows === 'releases') return <NextRelease target={target} />;
  const next = target.live?.next_run_at ?? null;
  return next === null ? '—' : format().dateTime(next);
};
