import { format, t } from '../i18n/i18n';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { PageHeader } from '../routes/PageHeader';
import styles from './Portal.module.css';
import { PortalFileUpload } from './PortalFileUpload';
import { PortalRecord } from './PortalRecord';
import { portalRequestQuery } from './portalQueries';

/** One data request: the records of the supplier and the values asked for. */
export const PortalRequestPage = ({ requestId }: { requestId: string }) => {
  const request = useQuery(portalRequestQuery(requestId));
  const detail = request.data;
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={detail?.workspace_name ?? ''}
        title={detail?.name ?? ''}
        subtitle={
          detail?.due_date
            ? t('suppliers.due', { date: format().date(detail.due_date) })
            : t('suppliers.noDue')
        }
      >
        <Link to="/supplier">{t('suppliers.backToRequests')}</Link>
      </PageHeader>
      {request.error && <p role="alert">{errorMessage(request.error)}</p>}
      {detail?.status === 'closed' && (
        <p className={styles.muted}>{t('suppliers.requestClosed')}</p>
      )}
      {detail && detail.instructions !== '' && (
        <section aria-label={t('suppliers.instructionsHeading')}>
          <p className={styles.instructions}>{detail.instructions}</p>
        </section>
      )}
      {detail?.status === 'open' && <PortalFileUpload key={requestId} requestId={requestId} />}
      <div className={styles.records}>
        {detail?.products.map(product => (
          <PortalRecord
            key={`${product.id}:${product.submission?.status ?? ''}:${product.submission?.decided_at ?? ''}`}
            request={detail}
            product={product}
          />
        ))}
      </div>
    </div>
  );
};
