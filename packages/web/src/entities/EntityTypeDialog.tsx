import { t } from '../i18n/i18n';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import { Checkbox } from '@hyllahq/components/Checkbox';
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
import { EntityTypeIconField } from './EntityTypeIconField';

/** Creates an entity type, with a default family. Groups and requirements are set on its page. */
export const EntityTypeDialog = ({
  onCreated,
  onClose
}: {
  onCreated?: (entityType: EntityType) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState<EntityTypeIconId | null>(null);
  const [canBeCategorized, setCanBeCategorized] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label);

  const create = useMutation({
    mutationFn: () =>
      api.entityTypes.create({
        workspace,
        code,
        label,
        icon,
        base_group_ids: [],
        can_be_categorized: canBeCategorized
      }),
    onSuccess: async entityType => {
      await Promise.all(
        ['entityTypes', 'families'].map(key => queryClient.invalidateQueries({ queryKey: [key] }))
      );
      onCreated?.(entityType);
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
          <DialogTitle>{t('entities.newEntityType')}</DialogTitle>
          <DialogDescription>{t('entities.aDefaultFamilyIsCreated')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            <EntityTypeIconField icon={icon} onChange={setIcon} disabled={create.isPending} />
            <Checkbox
              checked={canBeCategorized}
              onCheckedChange={checked => setCanBeCategorized(checked === true)}
              disabled={create.isPending}
            >
              {t('entities.canBeCategorized')}
            </Checkbox>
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
