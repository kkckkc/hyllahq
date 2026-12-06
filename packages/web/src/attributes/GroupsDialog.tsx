import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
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
import { api } from '../lib/apiClient';
import styles from './AttributeDialog.module.css';
import { codeFromLabel } from './attributeDraft';
import { errorMessage, WORKSPACE } from './attributeQueries';
import { canPromote, scopeLabel } from './scopeLabel';

const GroupRow = ({
  group,
  onError
}: {
  group: AttributeGroup;
  onError: (error: unknown) => void;
}) => {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(group.label);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['attributeGroups'] }),
      queryClient.invalidateQueries({ queryKey: ['attributes'] })
    ]);

  const rename = useMutation({
    mutationFn: () => api.attributeGroups.update({ workspace: WORKSPACE, id: group.id, label }),
    onSuccess: refresh,
    onError
  });
  const promote = useMutation({
    mutationFn: () =>
      api.attributeGroups.promote({
        workspace: WORKSPACE,
        id: group.id,
        to: { kind: 'global' }
      }),
    onSuccess: refresh,
    onError
  });
  const remove = useMutation({
    mutationFn: () => api.attributeGroups.delete({ workspace: WORKSPACE, id: group.id }),
    onSuccess: refresh,
    onError
  });

  return (
    <div className={styles.option}>
      <Input
        aria-label={`Label of ${group.code}`}
        value={label}
        onChange={event => setLabel(event.target.value)}
        onBlur={() => label.trim() && label !== group.label && rename.mutate()}
      />
      <code>{group.code}</code>
      <span>
        {scopeLabel(group.scope)}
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
      </span>
      <Button
        type="button"
        variant="ghost"
        tone="danger"
        size="sm"
        disabled={remove.isPending}
        onClick={() => {
          if (window.confirm(`Delete ${group.label}? Its attributes become ungrouped.`)) {
            remove.mutate();
          }
        }}
      >
        Delete
      </Button>
    </div>
  );
};

export const GroupsDialog = ({
  groups,
  onClose
}: {
  groups: AttributeGroup[];
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [error, setError] = useState<unknown>(null);

  const create = useMutation({
    mutationFn: () =>
      api.attributeGroups.create({ workspace: WORKSPACE, code: codeFromLabel(label), label }),
    onSuccess: async () => {
      setLabel('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['attributeGroups'] });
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
        <DialogTitle>Attribute groups</DialogTitle>
        <DialogDescription>
          Groups organise attributes. Deleting a group does not delete its attributes.
        </DialogDescription>
        <div className={styles.options}>
          {groups.map(group => (
            <GroupRow key={group.id} group={group} onError={setError} />
          ))}
          {groups.length === 0 && <p>No groups yet.</p>}
        </div>
        <Form onSubmit={submit}>
          <Field>
            <FieldLabel>New group</FieldLabel>
            <Input required value={label} onChange={event => setLabel(event.target.value)} />
          </Field>
          {error !== null && (
            <p className={styles.error} role="alert">
              {errorMessage(error)}
            </p>
          )}
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Close
            </Button>
            <Button type="submit" disabled={create.isPending || codeFromLabel(label) === ''}>
              Add group
            </Button>
          </DialogActions>
        </Form>
      </DialogContent>
    </Dialog>
  );
};
