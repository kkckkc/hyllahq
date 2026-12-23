import { t } from '../i18n/i18n';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { SupplierPeople } from './SupplierPeople';
import { SupplierRecords } from './SupplierRecords';
import { SupplierRequests } from './SupplierRequests';
import { suppliersQuery } from './supplierQueries';
import styles from './Suppliers.module.css';

/** One supplier: its people, the records it answers for and what it has been asked for. */
export const SupplierPage = ({ supplierId }: { supplierId: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canManage = useCan('members.manage');
  const suppliers = useQuery({ ...suppliersQuery(workspace), enabled: canManage });
  const supplier = suppliers.data?.find(candidate => candidate.id === supplierId);
  const [deleting, setDeleting] = useState(false);

  const remove = useMutation({
    mutationFn: () => api.suppliers.delete({ workspace, supplier_id: supplierId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      await navigate({ to: '/$workspace/settings/suppliers', params: { workspace } });
    }
  });

  if (!canManage) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow={t('common.settings')} title={t('suppliers.title')} />
        <p className={styles.muted}>{t('suppliers.onlyAdministrators')}</p>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('suppliers.title')}
        title={supplier?.name ?? ''}
        subtitle={supplier?.source}
      >
        <Link to="/$workspace/settings/suppliers" params={{ workspace }}>
          {t('suppliers.allSuppliers')}
        </Link>
        <Button variant="outline" tone="danger" onClick={() => setDeleting(true)}>
          {t('common.delete')}
        </Button>
      </PageHeader>
      {(suppliers.error ?? remove.error) && (
        <p role="alert">{errorMessage(suppliers.error ?? remove.error)}</p>
      )}
      {supplier && (
        <>
          <SupplierRequests supplierId={supplierId} />
          <SupplierRecords supplierId={supplierId} />
          <SupplierPeople supplierId={supplierId} />
        </>
      )}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogTitle>
            {t('suppliers.deleteSupplier', { name: supplier?.name ?? '' })}
          </AlertDialogTitle>
          <AlertDialogDescription>{t('suppliers.deleteSupplierHelp')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => remove.mutate()}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
