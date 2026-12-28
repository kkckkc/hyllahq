import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../channels/ChannelOverview.module.css';
import { t } from '../i18n/i18n';
import { recurrenceText } from '../recurring/recurrenceText';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { liveDeliveriesQuery } from './liveDeliveryQueries';
import { liveDeliveryState, liveRunResult } from './liveDeliveryText';

/** The live deliveries that reach a channel. */
export const ChannelLiveDeliveries = ({ channel }: { channel: string }) => {
  const workspace = useWorkspaceId();
  const deliveries = useQuery(liveDeliveriesQuery(workspace, channel));
  return (
    <section aria-labelledby="channel-live-deliveries" className={styles.panel} data-wide="true">
      <h2 id="channel-live-deliveries">{t('liveDeliveries.title')}</h2>
      {deliveries.error && <p role="alert">{errorMessage(deliveries.error)}</p>}
      {deliveries.data?.length === 0 && (
        <p className={styles.note}>
          {t('liveDeliveries.noneInChannel')}{' '}
          <Link to="/$workspace/live-deliveries" params={{ workspace }}>
            {t('liveDeliveries.showAll')}
          </Link>
        </p>
      )}
      <ul className={styles.targets}>
        {deliveries.data?.map(delivery => (
          <li key={delivery.id}>
            <Link to="/$workspace/live-deliveries/$id" params={{ workspace, id: delivery.id }}>
              {delivery.name}
            </Link>
            <span>{recurrenceText(delivery.recurrence)}</span>
            <span>{liveDeliveryState(delivery)}</span>
            <span>
              {delivery.latest_run ? liveRunResult(delivery.latest_run) : t('recurring.noRuns')}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
};
