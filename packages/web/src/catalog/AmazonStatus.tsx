import type { AmazonItemStatusCode } from '@hyllahq/api-types/amazon';
import { useQuery } from '@tanstack/react-query';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ReadinessPanel.module.css';
import { amazonStatusQuery } from './readinessQueries';

const STATUS_LABELS: Record<AmazonItemStatusCode, () => string> = {
  accepted: () => t('readiness.amazonAccepted'),
  invalid: () => t('readiness.amazonInvalid'),
  live: () => t('readiness.amazonLive'),
  issues: () => t('readiness.amazonIssues'),
  deleted: () => t('readiness.amazonDeleted')
};

/** How the record and its variants are listed on Amazon, and what Amazon says about them. */
export const AmazonStatus = ({
  entityId,
  channel,
  nameOf
}: {
  entityId: string;
  channel: string;
  nameOf: (entityId: string) => string;
}) => {
  const workspace = useWorkspaceId();
  const status = useQuery(amazonStatusQuery(workspace, entityId));
  const rows = (status.data ?? []).filter(row => row.channel === channel);
  if (rows.length === 0) return null;

  return (
    <section aria-label={t('readiness.amazonTitle')}>
      <h3 className={styles.groupLabel}>{t('readiness.amazonTitle')}</h3>
      <ul>
        {rows.map(row => (
          <li key={`${row.target_id}:${row.entity_id}`}>
            {row.target_name}
            {row.entity_id !== entityId && ` · ${nameOf(row.entity_id)}`} ·{' '}
            {t('readiness.amazonSku', { sku: row.sku })}
            {row.asin !== null && ` · ${t('readiness.amazonAsin', { asin: row.asin })}`} ·{' '}
            <strong>{STATUS_LABELS[row.status]()}</strong>
            <span className={styles.muted}> {format().dateTime(row.sent_at)}</span>
            {row.issues.length > 0 && (
              <ul>
                {row.issues.map(issue => (
                  <li key={`${issue.code}:${issue.message}`} className={styles.muted}>
                    {issue.attributes.length > 0 && `${issue.attributes.join(', ')}: `}
                    {issue.message}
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
