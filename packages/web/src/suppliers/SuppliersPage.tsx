import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { suppliersQuery } from './supplierQueries';
import styles from './Suppliers.module.css';

const NewSupplierDialog = ({ onClose }: { onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');

  const create = useMutation({
    mutationFn: () => api.suppliers.create({ workspace, name, code }),
    onSuccess: async supplier => {
      await queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      await navigate({
        to: '/$workspace/settings/suppliers/$supplierId',
        params: { workspace, supplierId: supplier.id }
      });
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('suppliers.newSupplier')}</DialogTitle>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                autoFocus
                required
                maxLength={200}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('common.code')}</FieldLabel>
              <Input
                required
                autoComplete="off"
                spellCheck={false}
                pattern="[a-z][a-z0-9_\-]{0,38}[a-z0-9]"
                value={code}
                onChange={event => setCode(event.target.value)}
              />
              <FieldDescription>{t('suppliers.codeHelp')}</FieldDescription>
            </Field>
            {create.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(create.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={create.isPending}>
              {t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** The suppliers of the workspace, whose people send data through the supplier portal. */
export const SuppliersPage = () => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canManage = useCan('members.manage');
  const suppliers = useQuery({ ...suppliersQuery(workspace), enabled: canManage });
  const [creating, setCreating] = useState(false);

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
        eyebrow={t('common.settings')}
        title={t('suppliers.title')}
        subtitle={t('suppliers.subtitle')}
      >
        <Button onClick={() => setCreating(true)}>{t('suppliers.newSupplier')}</Button>
      </PageHeader>
      {suppliers.error && <p role="alert">{errorMessage(suppliers.error)}</p>}
      {suppliers.data?.length === 0 && <p className={styles.muted}>{t('suppliers.noSuppliers')}</p>}
      {suppliers.data && suppliers.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.code')}</TableHead>
              <TableHead>{t('suppliers.records')}</TableHead>
              <TableHead>{t('suppliers.people')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {suppliers.data.map(supplier => (
              <TableRow
                key={supplier.id}
                className={styles.clickable}
                onClick={() =>
                  navigate({
                    to: '/$workspace/settings/suppliers/$supplierId',
                    params: { workspace, supplierId: supplier.id }
                  })
                }
              >
                <TableCell>{supplier.name}</TableCell>
                <TableCell>{supplier.code}</TableCell>
                <TableCell>{supplier.product_count}</TableCell>
                <TableCell>{supplier.user_count}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {creating && <NewSupplierDialog onClose={() => setCreating(false)} />}
    </div>
  );
};
