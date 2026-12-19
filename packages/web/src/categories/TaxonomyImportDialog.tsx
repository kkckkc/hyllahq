import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoryTreesPage.module.css';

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
        <DialogHeader>
          <DialogTitle>
            {tree ? t('categories.importNewVersion') : t('categories.importTaxonomy')}
          </DialogTitle>
          <DialogDescription>{t('categories.importDescription')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {!tree && (
              <>
                <Field>
                  <FieldLabel>{t('categories.taxonomySource')}</FieldLabel>
                  <select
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
                </Field>
                <Field>
                  <FieldLabel>{t('common.name')}</FieldLabel>
                  <Input required value={label} onChange={event => setLabel(event.target.value)} />
                </Field>
                <CodeField code={code} locked={locked} onChange={setCode} />
              </>
            )}
            <Field>
              <FieldLabel>{t(FILE_LABELS[source])}</FieldLabel>
              <Input
                type="file"
                required={source !== 'google'}
                accept={FILE_TYPES[source]}
                onChange={event => setFile(event.target.files?.[0] ?? null)}
              />
            </Field>
            {source === 'etim' && (
              <Field>
                <FieldLabel>{t('categories.etimLanguage')}</FieldLabel>
                <Input
                  required
                  pattern="[a-z]{2}(-[A-Za-z]{2})?"
                  value={language}
                  onChange={event => setLanguage(event.target.value)}
                />
              </Field>
            )}
            <Field>
              <FieldLabel>{t('categories.oldIdsAcceptedUntil')}</FieldLabel>
              <Input
                type="date"
                value={retireOn}
                onChange={event => setRetireOn(event.target.value)}
              />
            </Field>
            {run.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(run.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={run.isPending}>
              {run.isPending ? t('categories.importing') : t('categories.import')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
