import type { GdsnStatus as Status } from '@hyllahq/api-types/gdsn';
import { useQuery } from '@tanstack/react-query';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { gdsnStatusQuery } from './readinessQueries';
import styles from './ReadinessPanel.module.css';

const STATUS_LABELS: Record<Status, () => string> = {
  sent: () => t('readiness.gdsnSent'),
  received: () => t('readiness.gdsnReceived'),
  review: () => t('readiness.gdsnReview'),
  accepted: () => t('readiness.gdsnAccepted'),
  synchronised: () => t('readiness.gdsnSynchronised'),
  rejected: () => t('readiness.gdsnRejected')
};

/** What the data pools of a channel have answered about the record and its variants. */
export const GdsnStatus = ({
  entityId,
  channel,
  nameOf
}: {
  entityId: string;
  channel: string;
  nameOf: (entityId: string) => string;
}) => {
  const workspace = useWorkspaceId();
  const status = useQuery(gdsnStatusQuery(workspace, entityId));
  const rows = (status.data ?? []).filter(row => row.channel === channel);
  if (rows.length === 0) return null;

  return (
    <section aria-label={t('readiness.gdsnTitle')}>
      <h3 className={styles.groupLabel}>{t('readiness.gdsnTitle')}</h3>
      <ul>
        {rows.map(row => (
          <li key={`${row.target_id}:${row.entity_id}`}>
            {row.target_name}
            {row.entity_id !== entityId && ` · ${nameOf(row.entity_id)}`} ·{' '}
            {t('readiness.gdsnGtin', { gtin: row.gtin })} ·{' '}
            <strong>{STATUS_LABELS[row.status]()}</strong>
            <span className={styles.muted}> {format().dateTime(row.sent_at)}</span>
            {row.responses.length > 0 && (
              <ul>
                {row.responses.map(response => (
                  <li key={response.recipient_gln}>
                    {response.recipient_gln || t('readiness.gdsnDataPool')}:{' '}
                    {STATUS_LABELS[response.status]()}
                    {response.messages.map(message => (
                      <div key={`${message.code}:${message.text}`} className={styles.muted}>
                        {message.code === null ? message.text : `${message.code}: ${message.text}`}
                      </div>
                    ))}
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
