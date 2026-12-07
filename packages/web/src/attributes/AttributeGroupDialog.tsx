import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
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
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import styles from './AttributeDialog.module.css';
import { errorMessage, WORKSPACE } from './attributeQueries';
import { canPromote, scopeLabel } from './scopeLabel';

/** Creates an attribute group, or renames an existing one. */
export const AttributeGroupDialog = ({
  group,
  onCreated,
  onClose
}: {
  /** Null to create a new group */
  group: AttributeGroup | null;
  onCreated?: (group: AttributeGroup) => void;
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(group?.label ?? '');
  const [error, setError] = useState<unknown>(null);
  const { code, setCode, locked } = useCodeDraft(label, group?.code);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['attributeGroups'] }),
      queryClient.invalidateQueries({ queryKey: ['attributes'] })
    ]);

  const save = useMutation({
    mutationFn: async () => {
      if (group) {
        await api.attributeGroups.update({ workspace: WORKSPACE, id: group.id, label });
        return null;
      }
      return api.attributeGroups.create({ workspace: WORKSPACE, code, label });
    },
    onSuccess: async created => {
      await refresh();
      if (created) onCreated?.(created);
      onClose();
    },
    onError: setError
  });

  const promote = useMutation({
    mutationFn: () => {
      if (!group) throw new Error('No group to promote');
      return api.attributeGroups.promote({
        workspace: WORKSPACE,
        id: group.id,
        to: { kind: 'global' }
      });
    },
    onSuccess: async () => {
      await refresh();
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
          <DialogTitle>{group ? group.label : 'New attribute group'}</DialogTitle>
          <DialogDescription>
            Groups organise attributes. Deleting a group does not delete its attributes.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            {group && (
              <p>
                Scope: {scopeLabel(group.scope)}
                {canPromote(group.scope) && (
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    disabled={promote.isPending}
                    onClick={() => promote.mutate()}
                  >
                    Promote
                  </Button>
                )}
              </p>
            )}
            {error !== null && (
              <p className={styles.error} role="alert">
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
              disabled={save.isPending || label.trim() === '' || (!group && code === '')}
            >
              {group ? 'Save' : 'Create'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
