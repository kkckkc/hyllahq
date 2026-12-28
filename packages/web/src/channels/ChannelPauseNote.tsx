import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { ChannelWaiting } from '@hyllahq/api-types/deliveriesContract';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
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

/** Since when a channel is paused, by whom, and what it holds back; and what else is told there. */
export const ChannelPauseNote = ({
  channel,
  children
}: {
  channel: Channel;
  children?: ReactNode;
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
        <div className={styles.undecided}>
          <h2>{sinceText(channel.paused)}</h2>
          <p>{t('channels.pausedMeans')}</p>
          {waiting.data && <p>{waitingText(waiting.data)}</p>}
        </div>
      )}
      {children}
    </div>
  );
};
