import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { deliveryProblem, deliveryTone } from '../channels/deliveryRunText';
import { ReleaseHistoryLabel } from '../channels/ReleaseDialogs';
import { t } from '../i18n/i18n';
import { StatusDot } from '../lib/StatusDot';
import styles from './Targets.module.css';
import { lastResult } from './targetText';

/** How the last delivery to a target went, and what it was. */
export const LastDelivery = ({ target }: { target: DeliveryTarget }) => {
  const { last_run: run, channel } = target;
  if (run === null) return <span className={styles.muted}>{lastResult(target)}</span>;
  return (
    <>
      <StatusDot tone={deliveryTone(run)} />
      {lastResult(target)}
      <div className={styles.muted}>
        {run.release_id !== null && (
          <>
            <ReleaseHistoryLabel channel={channel} id={run.release_id} />
            {' · '}
          </>
        )}
        {t('catalogs.recordCount', { count: run.records })}
        {run.rejected_records !== null &&
          run.rejected_records > 0 &&
          `, ${t('catalogs.rejectedCount', { count: run.rejected_records })}`}
      </div>
      {deliveryProblem(run) !== null && <div className={styles.muted}>{deliveryProblem(run)}</div>}
    </>
  );
};
