import type { MerchantItemStatusCode } from '@hyllahq/api-types/googleMerchant';
import { useQuery } from '@tanstack/react-query';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ReadinessPanel.module.css';
import { merchantStatusQuery } from './readinessQueries';

const STATUS_LABELS: Record<MerchantItemStatusCode, () => string> = {
  sent: () => t('readiness.merchantSent'),
  accepted: () => t('readiness.merchantAccepted'),
  issues: () => t('readiness.merchantIssues'),
  deleted: () => t('readiness.merchantDeleted')
};

/** How the record and its variants stand in Merchant Center, and what Google says about them. */
export const MerchantStatus = ({
  entityId,
  channel,
  nameOf
}: {
  entityId: string;
  channel: string;
  nameOf: (entityId: string) => string;
}) => {
  const workspace = useWorkspaceId();
  const status = useQuery(merchantStatusQuery(workspace, entityId));
  const rows = (status.data ?? []).filter(row => row.channel === channel);
  if (rows.length === 0) return null;

  return (
    <section aria-label={t('readiness.merchantTitle')}>
      <h3 className={styles.groupLabel}>{t('readiness.merchantTitle')}</h3>
      <ul>
        {rows.map(row => (
          <li key={`${row.target_id}:${row.entity_id}`}>
            {row.target_name}
            {row.entity_id !== entityId && ` · ${nameOf(row.entity_id)}`} ·{' '}
            {t('readiness.merchantOfferId', { id: row.offer_id })} ·{' '}
            <strong>{STATUS_LABELS[row.status]()}</strong>
            <span className={styles.muted}> {format().dateTime(row.sent_at)}</span>
            {row.issues.length > 0 && (
              <ul>
                {row.issues.map(issue => (
                  <li key={JSON.stringify(issue)} className={styles.muted}>
                    {issue.attribute !== null && `${issue.attribute}: `}
                    {issue.message}
                    {issue.countries.length > 0 && ` (${issue.countries.join(', ')})`}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
