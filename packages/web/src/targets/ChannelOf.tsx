import type { Channel } from '@hyllahq/api-types/channelsContract';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Targets.module.css';

/** The page of something that belongs to a channel, once the channel is known. */
export const ChannelOf = ({
  code,
  children
}: {
  code: string;
  children: (channel: Channel) => ReactNode;
}) => {
  const channels = useQuery(channelsQuery(useWorkspaceId()));
  const channel = channels.data?.find(candidate => candidate.code === code);
  return (
    <div className={styles.page}>
      {channels.error && <p role="alert">{errorMessage(channels.error)}</p>}
      {channel ? children(channel) : channels.data && <p>{t('common.notFound')}</p>}
    </div>
  );
};
