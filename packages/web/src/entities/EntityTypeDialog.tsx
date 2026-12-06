import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { codeFromLabel } from '../attributes/attributeDraft';
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { GroupChecklist } from './GroupChecklist';

export const EntityTypeDialog = ({
  entityType,
  groups,
  onClose
}: {
  /** Null to create a new type */
  entityType: EntityType | null;
  groups: AttributeGroup[];
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(entityType?.label ?? '');
  const [baseGroupIds, setBaseGroupIds] = useState(entityType?.base_group_ids ?? []);
  const [error, setError] = useState<unknown>(null);
  const fromPlugin = entityType?.plugin != null;

  const save = useMutation({
    mutationFn: () =>
      entityType
        ? api.entityTypes.update({
            workspace: WORKSPACE,
            id: entityType.id,
            label,
            base_group_ids: baseGroupIds
          })
        : api.entityTypes.create({
            workspace: WORKSPACE,
            code: codeFromLabel(label),
            label,
            base_group_ids: baseGroupIds
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['entityTypes'] });
      await queryClient.invalidateQueries({ queryKey: ['families'] });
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
        <DialogTitle>{entityType ? entityType.label : 'New entity type'}</DialogTitle>
        <DialogDescription>
          {fromPlugin
            ? `This type comes from the ${entityType?.plugin} plugin and cannot be changed.`
            : 'Every family of the type includes the base groups. A default family is created with the type.'}
        </DialogDescription>
        <Form onSubmit={submit}>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input
              required
              disabled={fromPlugin}
              value={label}
              onChange={event => setLabel(event.target.value)}
            />
          </Field>
          {entityType ? (
            <p>
              Code <code>{entityType.code}</code>
            </p>
          ) : (
            <p>
              Code <code>{codeFromLabel(label) || '…'}</code>, permanent once created
            </p>
          )}
          <Field>
            <FieldLabel>Base groups</FieldLabel>
            <GroupChecklist
              groups={groups}
              value={baseGroupIds}
              disabledIds={fromPlugin ? groups.map(group => group.id) : []}
              onChange={setBaseGroupIds}
            />
          </Field>
          {error !== null && (
            <p className={dialogStyles.error} role="alert">
              {errorMessage(error)}
            </p>
          )}
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {fromPlugin ? 'Close' : 'Cancel'}
            </Button>
            {!fromPlugin && (
              <Button
                type="submit"
                disabled={
                  save.isPending ||
                  label.trim() === '' ||
                  (!entityType && codeFromLabel(label) === '')
                }
              >
                {entityType ? 'Save' : 'Create'}
              </Button>
            )}
          </DialogActions>
        </Form>
      </DialogContent>
    </Dialog>
  );
};
