import type { HomeChannel } from '@hyllahq/api-types/homeContract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { channelsQuery } from '../channels/channelQueries';
import { t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Home.module.css';
import { channelTone, validShare } from './homeFormat';
import { homeChannelsQuery } from './homeQueries';

const note = (channel: HomeChannel) => {
  const share = validShare(channel);
  const delivery = channel.last_delivery;
  return [
    share === null ? t('home.nothingScored') : t('home.validShare', { share }),
    ...(channel.rejected > 0 ? [t('home.rejected', { count: channel.rejected })] : []),
    delivery === null
      ? t('home.noDeliveries')
      : t(delivery.status === 'failed' ? 'home.lastDeliveryFailed' : 'home.lastDelivery', {
          when: ago(delivery.finished_at)
        })
  ].join(' · ');
};

/** Each channel's share of valid records, its rejections and its latest delivery. */
export const ChannelHealth = () => {
  const workspace = useWorkspaceId();
  const health = useQuery(homeChannelsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  if (!health.data) return null;
  const labelOf = new Map((channels.data ?? []).map(channel => [channel.code, channel.label]));

  return (
    <section aria-labelledby="channel-health-heading" className={styles.panel}>
      <h2 id="channel-health-heading" className={`${styles.title} ${styles.panelTitle}`}>
        {t('home.channelHealth')}
      </h2>
      {health.data.length === 0 ? (
        <p className={`${styles.muted} ${styles.panelEmpty}`}>{t('home.noChannels')}</p>
      ) : (
        <ul className={styles.rows}>
          {health.data.map(channel => (
            <li key={channel.channel}>
              <Link
                className={`${styles.row} ${styles.healthRow}`}
                to="/$workspace/channels/$channel"
                params={{ workspace, channel: channel.channel }}
              >
                <span className={styles.dot} data-tone={channelTone(channel)} aria-hidden="true" />
                <span className={styles.strong}>
                  {labelOf.get(channel.channel) ?? channel.channel}
                </span>
                <span className={styles.muted}>{note(channel)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
