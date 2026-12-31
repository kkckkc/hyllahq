import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { ChannelWaiting } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';
import { channelWaitingQuery } from './deliveryQueries';

const waitingText = ({ deliveries, releases, removals }: ChannelWaiting) => {
  const parts = [
    ...(deliveries > 0 ? [t('channels.waitingDeliveries', { count: deliveries })] : []),
    ...(releases > 0 ? [t('channels.waitingReleases', { count: releases })] : []),
    ...(removals > 0 ? [t('channels.waitingRemovals', { count: removals })] : [])
  ];
  return parts.length === 0
    ? t('channels.waitingNothing')
    : t('channels.waiting', { what: parts.join(', ') });
};

const sinceText = ({ at, by }: NonNullable<Channel['paused']>) => {
  const when = format().dateTime(at);
  return by === null
    ? t('channels.pausedSince', { when })
    : t('channels.pausedSinceBy', { when, name: by.name });
};

/** Since when a channel is paused, by whom, what it holds back, and a way to get it going again. */
export const ChannelPauseNote = ({
  channel,
  resuming,
  onResume
}: {
  channel: Channel;
  resuming: boolean;
  /** Left out for someone who cannot */
  onResume?: (() => void) | undefined;
}) => {
  const canView = useCanSomewhere('data.view');
  const paused = channel.paused !== null;
  const waiting = useQuery({
    ...channelWaitingQuery(useWorkspaceId(), channel.code),
    enabled: canView && paused
  });
  return (
    // There from the start, so that pausing is announced
    <div role="status" className={styles.status}>
      {channel.paused && (
        <Note
          tone="warn"
          action={
            onResume && (
              <Button variant="outline" tone="neutral" disabled={resuming} onClick={onResume}>
                {t('channels.resume')}
              </Button>
            )
          }
        >
          <p>
            <strong>{sinceText(channel.paused)}.</strong> {t('channels.pausedMeans')}{' '}
            {waiting.data && waitingText(waiting.data)}
          </p>
        </Note>
      )}
    </div>
  );
};
