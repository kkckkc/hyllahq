import type { Locale } from '@hyllahq/api-types/localesContract';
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
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { fallbackChainOf } from './localeDraft';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { LocaleDialog } from './LocaleDialog';
import { localesQuery } from './localeQueries';
import styles from './LocalesPage.module.css';

type Dialogs = { locale: Locale | null } | null;

export const LocalesPage = () => {
  const queryClient = useQueryClient();
  const locales = useQuery(localesQuery);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Locale | null>(null);
  const canEdit = useCan('schema.edit');

  const remove = useMutation({
    mutationFn: (code: string) => api.locales.delete({ workspace: WORKSPACE, locale: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['locales'] })
  });

  const failure = locales.error ?? remove.error;
  const localeList = locales.data ?? [];
  const labelOf = (code: string | null) =>
    code === null ? '' : (localeList.find(locale => locale.code === code)?.label ?? code);

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Locales"
        subtitle={locales.data ? `${locales.data.length} locales` : undefined}
      >
        {canEdit && <Button onClick={() => setDialog({ locale: null })}>New locale</Button>}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {locales.data?.length === 0 && (
        <p className={styles.muted}>
          No locales yet. Add the languages and regions your values are written in, and let each
          fall back to another, for example sv-FI to sv-SE to en.
        </p>
      )}
      {localeList.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Locale</TableHead>
              <TableHead>Falls back to</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {localeList.map(locale => (
              <TableRow key={locale.code}>
                <TableCell>
                  {locale.label} <code className={styles.code}>{locale.code}</code>
                </TableCell>
                <TableCell>
                  {locale.fallback_code === null ? (
                    <span className={styles.muted}>None</span>
                  ) : (
                    fallbackChainOf(localeList, locale.code).map(labelOf).join(' → ')
                  )}
                </TableCell>
                {canEdit && (
                  <TableCell>
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setDialog({ locale })}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        tone="danger"
                        size="sm"
                        onClick={() => {
                          remove.reset();
                          setDeleting(locale);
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
        <LocaleDialog
          key={dialog.locale?.code ?? 'new'}
          locale={dialog.locale}
          locales={localeList}
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete {deleting?.label}?</AlertDialogTitle>
          <AlertDialogDescription>
            A locale that a channel, another locale or a value still uses cannot be deleted.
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
