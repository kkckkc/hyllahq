import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { HomeChannel } from '@hyllahq/api-types/homeContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCanSomewhere } from '../auth/workspaceAccess';
import styles from '../channels/ChannelOverview.module.css';
import { describeDeliveries, pausedText, toneOf } from '../channels/channelOverview';
import { deliveriesQuery } from '../channels/deliveryQueries';
import { t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { StatusDot } from '../lib/StatusDot';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const ChannelRow = ({ channel, health }: { channel: Channel; health: HomeChannel | undefined }) => {
  const workspace = useWorkspaceId();
  const canView = useCanSomewhere('data.view');
  const targets = useQuery({
    ...deliveriesQuery(workspace, channel.code),
    enabled: canView,
    refetchInterval: false
  });
  const facts = [
    ...(channel.paused ? [pausedText(channel.paused)] : []),
    ...(targets.data ? [describeDeliveries(targets.data)] : []),
    ...(health?.last_delivery
      ? [t('catalogs.lastDelivered', { when: ago(health.last_delivery.finished_at) })]
      : []),
    ...(health && health.rejected > 0
      ? [t('catalogs.rejectedCount', { count: health.rejected })]
      : [])
  ];
  return (
    <li className={styles.channelRow}>
      <div className={styles.cardHead}>
        <StatusDot tone={toneOf(channel, health)} />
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
        <span className={styles.cardLocales}>{channel.locale_codes.join(' ')}</span>
      </div>
      {facts.length > 0 && <p className={styles.note}>{facts.join(' · ')}</p>}
    </li>
  );
};

/** The channels that send from a catalog, and a way to add one. */
export const CatalogChannelsPanel = ({
  channels,
  health,
  onAdd
}: {
  channels: readonly Channel[];
  /** Left out while it loads, or for someone who cannot see records */
  health: readonly HomeChannel[] | undefined;
  /** Left out for someone who cannot add channels */
  onAdd: (() => void) | undefined;
}) => (
  <section aria-labelledby="catalog-channels" className={styles.panel}>
    <div className={styles.blockHead}>
      <h2 id="catalog-channels">{t('common.channels')}</h2>
      {onAdd && (
        <Button variant="outline" tone="neutral" size="sm" onClick={onAdd}>
          {t('channels.newChannel')}
        </Button>
      )}
    </div>
    {channels.length === 0 ? (
      <p className={styles.note}>{t('channels.newChannelInHint')}</p>
    ) : (
      <ul className={styles.stack}>
        {channels.map(channel => (
          <ChannelRow
            key={channel.code}
            channel={channel}
            health={health?.find(row => row.channel === channel.code)}
          />
        ))}
      </ul>
    )}
  </section>
);
