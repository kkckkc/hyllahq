import { format, t } from '../i18n/i18n';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { PageHeader } from '../routes/PageHeader';
import { portalRequestsQuery } from './portalQueries';
import styles from './Portal.module.css';

/** What the team has asked the supplier of the signed in person for. */
export const PortalRequestsPage = () => {
  const requests = useQuery(portalRequestsQuery);
  const navigate = useNavigate();
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={requests.data?.[0]?.workspace_name ?? ''}
        title={t('suppliers.portalTitle')}
        subtitle={t('suppliers.portalSubtitle')}
      />
      {requests.error && <p role="alert">{errorMessage(requests.error)}</p>}
      {requests.data?.length === 0 && (
        <p className={styles.muted}>{t('suppliers.noPortalRequests')}</p>
      )}
      {requests.data && requests.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('suppliers.requestName')}</TableHead>
              <TableHead>{t('suppliers.dueDate')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {requests.data.map(request => (
              <TableRow
                key={request.id}
                onClick={() =>
                  navigate({
                    to: '/supplier/requests/$requestId',
                    params: { requestId: request.id }
                  })
                }
              >
                <TableCell>{request.name}</TableCell>
                <TableCell>
                  {request.due_date === null
                    ? t('suppliers.noDue')
                    : format().date(request.due_date)}
                </TableCell>
                <TableCell>
                  {request.status === 'closed' ? `${t('suppliers.closed')} · ` : ''}
                  {t('suppliers.progress', {
                    sent: request.sent_count,
                    total: request.product_count
                  })}
                  {request.rejected_count > 0 &&
                    ` · ${t('suppliers.rejected', { count: request.rejected_count })}`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
};
