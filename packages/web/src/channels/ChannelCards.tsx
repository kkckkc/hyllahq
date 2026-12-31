import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { HomeChannel } from '@hyllahq/api-types/homeContract';
import { t } from '../i18n/i18n';
import { ChannelCard } from './ChannelCard';
import styles from './ChannelOverview.module.css';

/** The channels of a catalog, or the global ones, and a way to add one. */
export const ChannelCards = ({
  name,
  channels,
  health,
  canEdit = false,
  onAdd
}: {
  /** What the channels are in */
  name: string;
  channels: readonly Channel[];
  /** Left out while it loads, or for someone who cannot see records */
  health: readonly HomeChannel[] | undefined;
  canEdit?: boolean;
  /** Left out for someone who cannot add channels */
  onAdd?: () => void;
}) => (
  <div className={styles.cards}>
    {channels.map(channel => (
      <ChannelCard
        key={channel.code}
        channel={channel}
        canEdit={canEdit}
        health={health?.find(row => row.channel === channel.code)}
      />
    ))}
    {onAdd ? (
      <button type="button" className={styles.add} onClick={onAdd}>
        <span aria-hidden="true">+</span>
        {t('channels.newChannelIn', { catalog: name })}
        {channels.length === 0 && (
          <span className={styles.note}>{t('channels.newChannelInHint')}</span>
        )}
      </button>
    ) : (
      channels.length === 0 && <p className={styles.note}>{t('channels.noChannelsHere')}</p>
    )}
  </div>
);
