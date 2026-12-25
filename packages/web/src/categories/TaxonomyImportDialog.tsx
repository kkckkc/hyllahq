import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoryDialog.module.css';
import { CategoryDialogHeader, CodeLine, DialogField, FormError } from './CategoryDialogParts';

/** Brand names, which are not translated. */
const SOURCE_NAMES: Record<TaxonomySource, string> = {
  google: 'Google',
  amazon: 'Amazon',
  etim: 'ETIM',
  gpc: 'GS1 GPC'
};

const FILE_LABELS = {
  google: 'categories.googleFile',
  amazon: 'categories.amazonFile',
  etim: 'categories.etimFile',
  gpc: 'categories.gpcFile'
} as const;
const FILE_TYPES: Record<TaxonomySource, string> = {
  google: '.txt,text/plain',
  amazon: '.xml,application/xml,text/xml',
  etim: '.xml,.zip,application/xml,text/xml,application/zip',
  gpc: '.xml,.zip,application/xml,text/xml,application/zip'
};

const POLL_MS = 1000;
/** After this the import is left to finish on its own. */
const POLLS = 180;

/** Imports a channel's taxonomy into a new tree, or a new version into the tree that holds it. */
export const TaxonomyImportDialog = ({
  tree,
  onClose,
  onImported
}: {
  /** The tree to import a new version into; null for a new tree. */
  tree: CategoryTree | null;
  onClose: () => void;
  onImported?: (code: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [source, setSource] = useState<TaxonomySource>(tree?.source ?? 'google');
  const [label, setLabel] = useState(tree?.label ?? SOURCE_NAMES.google);
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState('en');
  const [retireOn, setRetireOn] = useState(tree?.retire_old_ids_on ?? '');
  const { code, setCode, locked } = useCodeDraft(label, tree?.code);

  const run = useMutation({
    mutationFn: async () => {
      const { job_id } = await api.taxonomies.import({
        workspace,
        source,
        tree: code,
        label,
        file: file ?? undefined,
        language: source === 'etim' ? language : undefined,
        retire_old_ids_on: retireOn || undefined
      });
      for (let poll = 0; poll < POLLS; poll++) {
        const { status, error } = await api.taxonomies.importStatus({ workspace, id: job_id });
        if (status === 'succeeded') return;
        if (status === 'failed' || status === 'cancelled') {
          throw new Error(error ?? t('categories.importFailed'));
        }
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
      }
      throw new Error(t('categories.importStillRunning'));
    },
    onSuccess: async () => {
      await Promise.all(
        ['categoryTrees', 'categories', 'taxonomyUpdates'].map(key =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      );
      onImported?.(code);
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <CategoryDialogHeader
          title={tree ? t('categories.importNewVersion') : t('categories.importTaxonomy')}
          description={t('categories.importDescription')}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={styles.body}>
            {!tree && (
              <>
                <DialogField label={t('categories.taxonomySource')}>
                  {id => (
                    <select
                      id={id}
                      // biome-ignore lint/a11y/noAutofocus: otherwise the close button of the dialog has the focus
                      autoFocus
                      className={styles.select}
                      value={source}
                      onChange={event => {
                        const next = event.target.value as TaxonomySource;
                        setSource(next);
                        setLabel(SOURCE_NAMES[next]);
                      }}
                    >
                      {Object.entries(SOURCE_NAMES).map(([value, name]) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                  )}
                </DialogField>
                <DialogField label={t('common.name')}>
                  {id => (
                    <Input
                      id={id}
                      required
                      value={label}
                      onChange={event => setLabel(event.target.value)}
                    />
                  )}
                </DialogField>
                <CodeLine code={code} locked={locked} onChange={setCode} />
              </>
            )}
            <DialogField label={t(FILE_LABELS[source])}>
              {id => (
                <Input
                  id={id}
                  type="file"
                  className={styles.file}
                  autoFocus={tree !== null}
                  required={source !== 'google'}
                  accept={FILE_TYPES[source]}
                  onChange={event => setFile(event.target.files?.[0] ?? null)}
                />
              )}
            </DialogField>
            {source === 'etim' && (
              <DialogField label={t('categories.etimLanguage')}>
                {id => (
                  <Input
                    id={id}
                    required
                    pattern="[a-z]{2}(-[A-Za-z]{2})?"
                    value={language}
                    onChange={event => setLanguage(event.target.value)}
                  />
                )}
              </DialogField>
            )}
            <DialogField label={t('categories.oldIdsAcceptedUntil')}>
              {id => (
                <Input
                  id={id}
                  type="date"
                  value={retireOn}
                  onChange={event => setRetireOn(event.target.value)}
                />
              )}
            </DialogField>
            <FormError error={run.error} />
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={run.isPending || code === ''}>
              {run.isPending ? t('categories.importing') : t('categories.import')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
