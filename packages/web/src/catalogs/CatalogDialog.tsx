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
          <DialogTitle>{catalog ? catalog.label : 'New catalog'}</DialogTitle>
          <DialogDescription>
            A catalog groups an assortment and its channels within the workspace, such as the
            products sold in one country.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Name</FieldLabel>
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
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={save.isPending || label.trim() === '' || (!catalog && code === '')}
            >
              {catalog ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
