import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { useNavigate } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { ChannelBlock } from '../channels/ChannelBlock';
import styles from '../channels/ChannelOverview.module.css';
import { mixesDeliveries } from '../channels/channelOverview';
import { MixedTargetsNote } from '../channels/MixedTargetsNote';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { TargetsTable } from './TargetsTable';

/** Where a channel is delivered, and a way to add to that. */
export const ChannelTargets = ({
  channel,
  targets
}: {
  channel: Channel;
  targets: readonly DeliveryTarget[];
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canEdit = useCan('schema.edit');
  return (
    <ChannelBlock
      title={t('channels.publicationTargets')}
      actions={
        <>
          <span className={styles.note}>{t('targets.oneFile')}</span>
          {canEdit && (
            <Button
              onClick={() =>
                void navigate({
                  to: '/$workspace/channels/$channel/targets/new',
                  params: { workspace, channel: channel.code },
                  search: {}
                })
              }
            >
              {t('targets.add')}
            </Button>
          )}
        </>
      }
    >
      {mixesDeliveries(targets) && <MixedTargetsNote channel={channel} onTargets />}
      {targets.length === 0 ? (
        <div className={styles.empty}>
          <p>{t('channels.noDeliveryTargets')}</p>
          <p className={styles.note}>{t('targets.whatItIs')}</p>
        </div>
      ) : (
        <div className={styles.flush}>
          <TargetsTable targets={targets.map(target => ({ channel, target }))} />
        </div>
      )}
    </ChannelBlock>
  );
};
