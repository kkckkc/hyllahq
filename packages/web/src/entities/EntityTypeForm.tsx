import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { Button } from '@hyllahq/components/Button';
import { Form, FormActions } from '@hyllahq/components/Form';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import styles from './EntityTypesPage.module.css';
import { GroupChecklist } from './GroupChecklist';

/** Creates an entity type, or edits an existing one, inline. */
export const EntityTypeForm = ({
  entityType,
  groups,
  onSaved
}: {
  /** Null to create a new type */
  entityType: EntityType | null;
  groups: AttributeGroup[];
  onSaved?: (entityType: EntityType) => void;
}) => {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(entityType?.label ?? '');
  const [baseGroupIds, setBaseGroupIds] = useState(entityType?.base_group_ids ?? []);
  const [error, setError] = useState<unknown>(null);
  const fromPlugin = entityType?.plugin != null;
  const { code, setCode, locked } = useCodeDraft(label, entityType?.code);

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
            code,
            label,
            base_group_ids: baseGroupIds
          }),
    onSuccess: async saved => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['entityTypes'] });
      await queryClient.invalidateQueries({ queryKey: ['families'] });
      onSaved?.(saved);
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Form onSubmit={submit} className={styles.form}>
      <p className={styles.muted}>
        {fromPlugin
          ? `This type comes from the ${entityType?.plugin} plugin and cannot be changed.`
          : 'Every family of the type includes the base groups. A default family is created with the type.'}
      </p>
      <Field>
        <FieldLabel>Name</FieldLabel>
        <Input
          required
          disabled={fromPlugin}
          value={label}
          onChange={event => setLabel(event.target.value)}
        />
      </Field>
      <CodeField code={code} locked={locked} onChange={setCode} />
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
      {!fromPlugin && (
        <FormActions>
          <Button
            type="submit"
            disabled={save.isPending || label.trim() === '' || (!entityType && code === '')}
          >
            {entityType ? 'Save' : 'Create'}
          </Button>
        </FormActions>
      )}
    </Form>
  );
};
