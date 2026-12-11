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
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { Switch } from '@hyllahq/components/Switch';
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
import { fallbackChainOf } from './localeDraft';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { LocaleDialog } from './LocaleDialog';
import { localesQuery } from './localeQueries';
import styles from './LocalesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { locale: Locale | null } | null;

export const LocalesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const locales = useQuery(localesQuery(workspace));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleting, setDeleting] = useState<Locale | null>(null);
  const canEdit = useCan('schema.edit');

  const remove = useMutation({
    mutationFn: (code: string) => api.locales.delete({ workspace, locale: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['locales'] })
  });

  const toggle = useMutation({
    mutationFn: (change: { code: string; enabled: boolean }) =>
      api.locales.update({
        workspace,
        locale: change.code,
        enabled: change.enabled
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['locales'] })
  });

  const failure = locales.error ?? remove.error ?? toggle.error;
  const localeList = locales.data ?? [];

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Languages"
        subtitle="Each language falls back along a chain when a value is missing. The chain is used everywhere: editor, assets, feeds."
      >
        {canEdit && <Button onClick={() => setDialog({ locale: null })}>Add language</Button>}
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
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Falls back to</TableHead>
              <TableHead>On</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {localeList.map(locale => (
              <TableRow
                key={locale.code}
                className={canEdit ? styles.clickable : undefined}
                onClick={canEdit ? () => setDialog({ locale }) : undefined}
              >
                <TableCell>
                  <code className={styles.code}>{locale.code}</code>
                </TableCell>
                <TableCell>{locale.label}</TableCell>
                <TableCell>
                  <span className={styles.chain}>
                    {fallbackChainOf(localeList, locale.code).map(code => (
                      <code key={code} className={styles.chip}>
                        {code}
                      </code>
                    ))}
                    {locale.fallback_code === null && (
                      <span className={styles.muted}>base language</span>
                    )}
                  </span>
                </TableCell>
                <TableCell onClick={event => event.stopPropagation()}>
                  <Switch
                    size="sm"
                    className={styles.toggle}
                    aria-label={`${locale.label} enabled`}
                    checked={locale.enabled}
                    disabled={!canEdit || toggle.isPending}
                    onCheckedChange={enabled => {
                      toggle.reset();
                      toggle.mutate({ code: locale.code, enabled });
                    }}
                  />
                </TableCell>
                {canEdit && (
                  <TableCell onClick={event => event.stopPropagation()}>
                    <span className={styles.actions}>
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              aria-label={`Actions for ${locale.label}`}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem onClick={() => setDialog({ locale })}>Edit</MenuItem>
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => {
                              remove.reset();
                              setDeleting(locale);
                            }}
                          >
                            Delete
                          </MenuItem>
                        </MenuContent>
                      </Menu>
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
