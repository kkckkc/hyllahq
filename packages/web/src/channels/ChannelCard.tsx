import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { HomeChannel } from '@hyllahq/api-types/homeContract';
import { Tooltip } from '@hyllahq/components/Tooltip';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCanSomewhere } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { Note } from '../lib/Note';
import { Pill } from '../lib/Pill';
import { StatusDot } from '../lib/StatusDot';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';
import { NarrowedTo } from './ChannelConditions';
import { mainTarget, pausedText, toneOf } from './channelOverview';
import { deliveriesQuery } from './deliveryQueries';

/** A channel at a glance; the whole card opens its page. */
export const ChannelCard = ({
  channel,
  health,
  canEdit
}: {
  channel: Channel;
  /** Left out while it loads, or for someone who cannot see records */
  health: HomeChannel | undefined;
  canEdit: boolean;
}) => {
  const workspace = useWorkspaceId();
  const canView = useCanSomewhere('data.view');
  const targets = useQuery({
    ...deliveriesQuery(workspace, channel.code),
    enabled: canView,
    // Only the panel that starts deliveries has to follow them
    refetchInterval: false
  });
  const main = targets.data && mainTarget(targets.data);
  const toTargets = {
    to: '/$workspace/channels/$channel',
    params: { workspace, channel: channel.code },
    search: { tab: 'targets' }
  } as const;
  return (
    <article className={styles.card} data-paused={channel.paused !== null || undefined}>
      <header className={styles.cardHead}>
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
        <span className={styles.cardLocales}>{channel.locale_codes.join(' · ')}</span>
      </header>
      {channel.paused && <Note tone="warn">{pausedText(channel.paused)}</Note>}
      {(targets.data || channel.criteria) && (
        <div className={styles.cardTargets}>
          {main && (
            <>
              <span className={styles.strong}>{main.name}</span>
              <span className={styles.note}>· {main.timing}</span>
              {main.more > 0 && (
                <Link {...toTargets} className={styles.above}>
                  {t('channels.moreTargets', { count: main.more })}
                </Link>
              )}
            </>
          )}
          {main === null && <span className={styles.strong}>{t('channels.noTargetYet')}</span>}
          {channel.criteria && (
            <span className={styles.above}>
              <Tooltip content={<NarrowedTo channel={channel} />}>
                <button type="button" className={styles.bare}>
                  <Pill tone="info">{t('channels.narrowed')}</Pill>
                </button>
              </Tooltip>
            </span>
          )}
        </div>
      )}
      {health && (
        <>
          <dl className={styles.figures}>
            <div>
              <dt>{t('channels.inScope')}</dt>
              <dd>{format().number(health.records)}</dd>
            </div>
            <div>
              <dt>{t('channels.valid')}</dt>
              <dd>{health.records === 0 ? '—' : format().number(health.valid)}</dd>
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
          <footer className={styles.note}>
            {main === null && canEdit ? (
              <Link {...toTargets} className={styles.above}>
                {t('channels.nothingSentYet')}
              </Link>
            ) : health.last_delivery === null ? (
              t('channels.neverDelivered')
            ) : (
              t(
                health.last_delivery.status === 'failed'
                  ? 'channels.lastDeliveryFailedAgo'
                  : 'channels.lastDeliveryAgo',
                { when: ago(health.last_delivery.finished_at) }
              )
            )}
          </footer>
        </>
      )}
    </article>
  );
};
