import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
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
        eyebrow="Distribution"
        title="Catalogs"
        subtitle={catalogs.data ? `${catalogs.data.length} catalogs` : undefined}
      >
        {canEdit && <Button onClick={() => setDialog({ catalog: null })}>New catalog</Button>}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {catalogs.data?.length === 0 && (
        <p className={styles.muted}>
          No catalogs yet. A catalog groups an assortment and the channels that publish it, such as
          the products sold in one country.
        </p>
      )}
      {catalogList.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Catalog</TableHead>
              <TableHead>Channels</TableHead>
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
                    <span className={styles.muted}>None</span>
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
                        Edit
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
                        Delete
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
          <AlertDialogTitle>Delete {deleting?.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            A catalog that a channel still belongs to cannot be deleted.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() => deleting && remove.mutate(deleting.code)}
            >
              Delete
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
