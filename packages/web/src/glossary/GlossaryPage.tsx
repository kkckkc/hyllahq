import type { GlossaryTerm } from '@hyllahq/api-types/glossaryContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { GlossaryDialog } from './GlossaryDialog';
import { glossaryQuery } from './glossaryQueries';
import styles from './GlossaryPage.module.css';

const download = (filename: string, content: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

/** The preferred terms and the terms not to translate, per language translated into. */
export const GlossaryPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const terms = useQuery(glossaryQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  // Null shows every language
  const [filter, setFilter] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ term: GlossaryTerm | null } | null>(null);
  const [deleting, setDeleting] = useState<GlossaryTerm | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['glossary'] });
  const remove = useMutation({
    mutationFn: (id: string) => api.glossary.delete({ workspace, id }),
    onSuccess: refresh
  });
  const importCsv = useMutation({
    mutationFn: async (chosen: File) =>
      api.glossary.import({ workspace, csv: await chosen.text() }),
    onSuccess: refresh
  });
  const exportCsv = useMutation({
    mutationFn: () => api.glossary.export({ workspace }),
    onSuccess: ({ csv }) => download('glossary.csv', csv)
  });

  const failure =
    terms.error ?? locales.error ?? remove.error ?? importCsv.error ?? exportCsv.error;
  const shown = (terms.data ?? []).filter(term => filter === null || term.locale === filter);
  const used = [...new Set((terms.data ?? []).map(term => term.locale))].sort();
  const languageName = (code: string) =>
    code === ''
      ? t('glossary.everyLanguage')
      : (locales.data?.find(locale => locale.code === code)?.label ?? code);
  const imported = importCsv.data;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('glossary.title')}
        subtitle={t('glossary.subtitle')}
      >
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={event => {
            const chosen = event.target.files?.[0];
            // So that the same file can be chosen again
            event.target.value = '';
            if (chosen) importCsv.mutate(chosen);
          }}
        />
        <Button
          variant="ghost"
          tone="neutral"
          disabled={importCsv.isPending}
          onClick={() => file.current?.click()}
        >
          {t('glossary.importCsv')}
        </Button>
        <Button variant="ghost" tone="neutral" onClick={() => exportCsv.mutate()}>
          {t('glossary.exportCsv')}
        </Button>
        <Button onClick={() => setDialog({ term: null })}>{t('glossary.addTerm')}</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <p className={styles.muted}>{t('glossary.csvHelp')}</p>
      {imported &&
        (imported.errors.length === 0 ? (
          <p role="status">
            {t('glossary.imported', { created: imported.created, updated: imported.updated })}
          </p>
        ) : (
          <div role="alert">
            <p>{t('glossary.nothingImported')}</p>
            <ul>
              {imported.errors.map(error => (
                <li key={error.row}>
                  {t('glossary.rowError', { row: error.row, message: error.message })}
                </li>
              ))}
            </ul>
          </div>
        ))}
      {used.length > 1 && (
        <Field className={styles.filter}>
          <FieldLabel>{t('glossary.language')}</FieldLabel>
          <ChoiceSelect
            label={t('glossary.language')}
            value={filter ?? ''}
            items={[
              { value: '', label: t('glossary.allLanguages') },
              ...used.map(code => ({ value: code, label: languageName(code) }))
            ]}
            onChange={code => setFilter(code === '' ? null : code)}
          />
        </Field>
      )}
      {terms.data?.length === 0 && <p className={styles.muted}>{t('glossary.noTerms')}</p>}
      {shown.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('glossary.term')}</TableHead>
              <TableHead>{t('glossary.translation')}</TableHead>
              <TableHead>{t('glossary.language')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map(term => (
              <TableRow key={term.id}>
                <TableCell>{term.term}</TableCell>
                <TableCell>
                  {term.translation ?? (
                    <span className={styles.muted}>{t('glossary.notTranslated')}</span>
                  )}
                </TableCell>
                <TableCell>{languageName(term.locale)}</TableCell>
                <TableCell>
                  <span className={styles.actions}>
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            tone="neutral"
                            size="sm"
                            aria-label={t('glossary.actionsFor', { term: term.term })}
                          />
                        }
                      >
                        <MoreIcon />
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem onClick={() => setDialog({ term })}>{t('common.edit')}</MenuItem>
                        <MenuItem
                          tone="danger"
                          icon={<TrashIcon />}
                          onClick={() => {
                            remove.reset();
                            setDeleting(term);
                          }}
                        >
                          {t('common.delete')}
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog && (
        <GlossaryDialog
          key={dialog.term?.id ?? 'new'}
          term={dialog.term}
          locales={locales.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.term })}</AlertDialogTitle>
          <AlertDialogDescription>{t('glossary.deleteHelp')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
