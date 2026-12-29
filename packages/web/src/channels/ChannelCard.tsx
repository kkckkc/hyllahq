import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { HomeChannel } from '@hyllahq/api-types/homeContract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { channelTone, validShare } from '../home/homeFormat';
import { format, t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';
import { NarrowedTo } from './ChannelConditions';
import { describeTargets, pausedText } from './channelOverview';
import { deliveriesQuery } from './deliveryQueries';

export const lastDeliveryText = (health: HomeChannel) =>
  health.last_delivery === null
    ? t('channels.neverDelivered')
    : t(
        health.last_delivery.status === 'failed'
          ? 'channels.deliveryFailedAgo'
          : 'channels.deliveredAgo',
        { target: health.last_delivery.target, when: ago(health.last_delivery.finished_at) }
      );

/** A channel at a glance; the whole card opens its page. */
export const ChannelCard = ({
  channel,
  health
}: {
  channel: Channel;
  /** Left out while it loads, or for someone who cannot see records */
  health: HomeChannel | undefined;
}) => {
  const workspace = useWorkspaceId();
  const canView = useCanSomewhere('data.view');
  const targets = useQuery({
    ...deliveriesQuery(workspace, channel.code),
    enabled: canView,
    // Only the panel that starts deliveries has to follow them
    refetchInterval: false
  });
  const share = health && validShare(health);
  return (
    <article className={styles.card}>
      <header className={styles.cardHead}>
        <span
          className={styles.dot}
          data-tone={channel.paused ? 'warn' : health ? channelTone(health) : 'idle'}
          aria-hidden="true"
        />
        <h3 className={styles.cardTitle}>
          <Link
            to="/$workspace/channels/$channel"
            params={{ workspace, channel: channel.code }}
            search={{}}
            className={styles.cardLink}
          >
            {channel.label}
          </Link>
        </h3>
        <span className={styles.cardLocales}>{channel.locale_codes.join(' · ')}</span>
      </header>
      {channel.paused && <p className={styles.paused}>{pausedText(channel.paused)}</p>}
      {channel.criteria && (
        <div className={styles.note}>
          <NarrowedTo channel={channel} />
        </div>
      )}
      {targets.data && <p className={styles.note}>{describeTargets(targets.data)}</p>}
      {health && (
        <>
          <dl className={styles.figures}>
            <div>
              <dt>{t('channels.inScope')}</dt>
              <dd>{format().number(health.records)}</dd>
            </div>
            <div>
              <dt>{t('channels.valid')}</dt>
              <dd>{share === null ? '—' : `${share}%`}</dd>
            </div>
            <div>
              <dt>{t('channels.rejected')}</dt>
              <dd data-attention={health.rejected > 0 ? 'true' : undefined}>
                {health.rejected === 0 ? (
                  format().number(0)
                ) : (
                  <Link
                    to="/$workspace/channels/$channel"
                    params={{ workspace, channel: channel.code }}
                    search={{ issue: 'rejected' }}
                    hash="channel-issues"
                    aria-label={t('channels.rejectedOpen', { count: health.rejected })}
                    className={styles.countLink}
                  >
                    {format().number(health.rejected)}
                  </Link>
                )}
              </dd>
            </div>
          </dl>
          <footer className={styles.cardFoot}>{lastDeliveryText(health)}</footer>
        </>
      )}
    </article>
  );
};
