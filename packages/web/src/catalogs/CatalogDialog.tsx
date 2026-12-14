import { t } from '../i18n/i18n';
import type { Catalog } from '@hyllahq/api-types/catalogsContract';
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
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Creates a catalog, or renames an existing one. */
export const CatalogDialog = ({
  catalog,
  onClose
}: {
  /** Null to create a new catalog */
  catalog: Catalog | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(catalog?.label ?? '');
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, catalog?.code);

  const save = useMutation({
    mutationFn: async () => {
      if (catalog) {
        await api.catalogs.update({ workspace, catalog: catalog.code, label });
        return;
      }
      await api.catalogs.create({ workspace, code, label });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['catalogs'] });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{catalog ? catalog.label : t('catalogs.newCatalog')}</DialogTitle>
          <DialogDescription>{t('catalogs.aCatalogGroupsAnAssortment')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={save.isPending || label.trim() === '' || (!catalog && code === '')}
            >
              {catalog ? t('common.save') : t('common.create')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
