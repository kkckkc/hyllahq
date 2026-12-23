import { t } from '../i18n/i18n';
import type { Family } from '@hyllahq/api-types/entityTypesContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Creates a family of an entity type. */
export const FamilyDialog = ({
  entityTypeId,
  onCreated,
  onClose
}: {
  entityTypeId: string;
  onCreated?: (family: Family) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label);

  const create = useMutation({
    mutationFn: () =>
      api.families.create({
        workspace,
        entity_type_id: entityTypeId,
        code,
        label
      }),
    onSuccess: async family => {
      await queryClient.invalidateQueries({ queryKey: ['families'] });
      onCreated?.(family);
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('entities.newFamily')}</DialogTitle>
          <DialogDescription>{t('entities.aFamilyAddsGroupsTo')}</DialogDescription>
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
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={create.isPending || label.trim() === '' || code === ''}
            >
              {t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
