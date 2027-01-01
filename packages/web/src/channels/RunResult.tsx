import type { DeliveryRun } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { t } from '../i18n/i18n';
import { StatusDot } from '../lib/StatusDot';
import styles from './ChannelOverview.module.css';
import { deliveryFiles, deliveryProblem, deliveryStatus, deliveryTone } from './deliveryRunText';

/** How a delivery went, what was wrong with it, and a way to what was rejected. */
export const RunResult = ({
  run,
  onRejections
}: {
  run: DeliveryRun;
  onRejections: () => void;
}) => {
  const problem = deliveryProblem(run);
  const files = deliveryFiles(run);
  return (
    <>
      <StatusDot tone={deliveryTone(run)} />
      {deliveryStatus(run)}
      {problem !== null && <div className={styles.note}>{problem}</div>}
      {files !== null && <div className={styles.note}>{files}</div>}
      {run.written_path !== null && (
        <div className={styles.note}>
          <code>{run.written_path}</code>
        </div>
      )}
      {run.rejected_records !== null && run.rejected_records > 0 && (
        <div>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onRejections}>
            {t('channels.deliveryViewRejections', { count: run.rejected_records })}
          </Button>
        </div>
      )}
    </>
  );
};
