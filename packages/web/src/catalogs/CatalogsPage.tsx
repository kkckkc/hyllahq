import { t } from '../i18n/i18n';
import type { Catalog } from '@hyllahq/api-types/catalogsContract';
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
import { useCan } from '../auth/workspaceAccess';
import { channelsQuery } from '../channels/channelQueries';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { CatalogDialog } from './CatalogDialog';
import { catalogsQuery } from './catalogQueries';
import styles from './CatalogsPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { catalog: Catalog | null } | null;

export const CatalogsPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Catalog | null>(null);
  const canEdit = useCan('schema.edit');

  const remove = useMutation({
    mutationFn: (code: string) => api.catalogs.delete({ workspace, catalog: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catalogs'] })
  });

  const failure = catalogs.error ?? channels.error ?? remove.error;
  const catalogList = catalogs.data ?? [];
  const channelsOf = (code: string) =>
    (channels.data ?? []).filter(channel => channel.catalog_code === code);

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.distribution')}
        title={t('common.catalogs')}
        subtitle={
          catalogs.data ? t('catalogs.catalogs2', { total: catalogs.data.length }) : undefined
        }
      >
        {canEdit && (
          <Button onClick={() => setDialog({ catalog: null })}>{t('catalogs.newCatalog')}</Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {catalogs.data?.length === 0 && (
        <p className={styles.muted}>{t('catalogs.noCatalogsYetACatalog')}</p>
      )}
      {catalogList.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.catalog')}</TableHead>
              <TableHead>{t('common.channels')}</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {catalogList.map(catalog => (
              <TableRow key={catalog.code}>
                <TableCell>
                  {catalog.label} <code className={styles.code}>{catalog.code}</code>
                </TableCell>
                <TableCell>
                  {channelsOf(catalog.code).length === 0 ? (
                    <span className={styles.muted}>{t('common.none')}</span>
                  ) : (
                    channelsOf(catalog.code)
                      .map(channel => channel.label)
                      .join(', ')
                  )}
                </TableCell>
                {canEdit && (
                  <TableCell>
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setDialog({ catalog })}
                      >
                        {t('common.edit')}
                      </Button>
                      <Button
                        variant="ghost"
                        tone="danger"
                        size="sm"
                        onClick={() => {
                          remove.reset();
                          setDeleting(catalog);
                        }}
                      >
                        {t('common.delete')}
                      </Button>
                    </span>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog && (
        <CatalogDialog
          key={dialog.catalog?.code ?? 'new'}
          catalog={dialog.catalog}
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.label })}</AlertDialogTitle>
          <AlertDialogDescription>{t('catalogs.aCatalogThatAChannel')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.code)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
