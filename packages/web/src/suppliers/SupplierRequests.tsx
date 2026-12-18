import { format, t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { DataRequestDialog } from './DataRequestDialog';
import { supplierRequestsQuery } from './supplierQueries';
import styles from './Suppliers.module.css';

/** Hands a text to the browser as a file to save. */
const download = (filename: string, content: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

/** What the team has asked a supplier for, and how far the supplier has come. */
export const SupplierRequests = ({ supplierId }: { supplierId: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const requests = useQuery(supplierRequestsQuery(workspace, supplierId));
  const [creating, setCreating] = useState(false);

  const close = useMutation({
    mutationFn: (request_id: string) =>
      api.suppliers.requests.close({ workspace, supplier_id: supplierId, request_id }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['suppliers', workspace] })
  });
  const template = useMutation({
    mutationFn: async (request_id: string) => {
      const file = await api.suppliers.requests.template({
        workspace,
        supplier_id: supplierId,
        request_id
      });
      download(file.filename, file.content);
    }
  });
  const failure = requests.error ?? close.error ?? template.error;

  return (
    <section className={styles.section} aria-label={t('suppliers.dataRequests')}>
      <h2 className={styles.sectionTitle}>{t('suppliers.dataRequests')}</h2>
      <p className={styles.muted}>{t('suppliers.dataRequestsHelp')}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <div>
        <Button variant="outline" tone="neutral" onClick={() => setCreating(true)}>
          {t('suppliers.newRequest')}
        </Button>
      </div>
      {requests.data?.length === 0 && <p className={styles.muted}>{t('suppliers.noRequests')}</p>}
      {requests.data && requests.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('suppliers.requestName')}</TableHead>
              <TableHead>{t('suppliers.dueDate')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {requests.data.map(request => (
              <TableRow key={request.id}>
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
                <TableCell>
                  <span className={styles.actions}>
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      disabled={template.isPending}
                      onClick={() => template.mutate(request.id)}
                    >
                      {t('suppliers.downloadTemplate')}
                    </Button>
                    {request.status === 'open' && (
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        disabled={close.isPending}
                        onClick={() => close.mutate(request.id)}
                      >
                        {t('suppliers.closeRequest')}
                      </Button>
                    )}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {creating && <DataRequestDialog supplierId={supplierId} onClose={() => setCreating(false)} />}
    </section>
  );
};
