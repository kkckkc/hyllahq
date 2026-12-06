import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType, Family } from '@hyllahq/api-types/entityTypesContract';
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { codeFromLabel } from '../attributes/attributeDraft';
import { attributesQuery, errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { effectiveGroupIds } from './entityTypeDraft';
import {
  channelsQuery,
  effectiveFamilyQuery,
  familiesQuery,
  familyRequirementsQuery,
  typeRequirementsQuery
} from './entityTypeQueries';
import { RequirementsEditor } from './RequirementsEditor';
import styles from './EntityTypesPage.module.css';
import { GroupChecklist } from './GroupChecklist';

const FamilyRow = ({
  entityType,
  family,
  groups,
  attributes,
  channels,
  canEdit,
  onError
}: {
  entityType: EntityType;
  family: Family;
  groups: AttributeGroup[];
  attributes: Attribute[];
  channels: { code: string; label: string }[];
  canEdit: boolean;
  onError: (error: unknown) => void;
}) => {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(family.label);
  const editable = canEdit && entityType.plugin === null;

  const effective = useQuery(effectiveFamilyQuery(family.id));
  const own = useQuery(familyRequirementsQuery(family.id));
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['families'] }),
      queryClient.invalidateQueries({ queryKey: ['requirements'] })
    ]);
  const setRequirements = useMutation({
    mutationFn: (requirements: { channel: string; attribute_id: string }[]) =>
      api.requirements.setForFamily({ workspace: WORKSPACE, id: family.id, requirements }),
    onSuccess: refresh,
    onError
  });
  const inSet = new Set(effective.data?.attribute_ids ?? []);
  const update = useMutation({
    mutationFn: (change: { label?: string; group_ids?: string[] }) =>
      api.families.update({ workspace: WORKSPACE, id: family.id, ...change }),
    onSuccess: refresh,
    onError
  });
  const remove = useMutation({
    mutationFn: () => api.families.delete({ workspace: WORKSPACE, id: family.id }),
    onSuccess: refresh,
    onError
  });

  return (
    <div className={styles.family}>
      <div className={styles.familyHeader}>
        <Input
          aria-label={`Name of ${family.code}`}
          disabled={!editable}
          value={label}
          onChange={event => setLabel(event.target.value)}
          onBlur={() => label.trim() && label !== family.label && update.mutate({ label })}
        />
        <code>{family.code}</code>
        {family.is_default ? (
          <span className={styles.muted}>Default</span>
        ) : (
          editable && (
            <Button
              type="button"
              variant="ghost"
              tone="danger"
              size="sm"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Delete ${family.label}?`)) remove.mutate();
              }}
            >
              Delete
            </Button>
          )
        )}
      </div>
      <GroupChecklist
        groups={groups}
        value={effectiveGroupIds(entityType.base_group_ids, family.group_ids)}
        disabledIds={editable ? entityType.base_group_ids : groups.map(group => group.id)}
        onChange={ids =>
          update.mutate({ group_ids: ids.filter(id => !entityType.base_group_ids.includes(id)) })
        }
      />
      {family.warnings?.map(warning => (
        <p key={warning} className={styles.muted}>
          {warning}
        </p>
      ))}
      <strong>Required per channel</strong>
      <RequirementsEditor
        attributes={attributes.filter(attribute => inSet.has(attribute.id))}
        channels={channels}
        value={own.data ?? []}
        inherited={(effective.data?.requirements ?? []).filter(r => r.inherited)}
        editable={canEdit && entityType.plugin === null}
        onChange={requirements => setRequirements.mutate(requirements)}
      />
    </div>
  );
};

export const FamiliesDialog = ({
  entityType,
  groups,
  canEdit,
  onClose
}: {
  entityType: EntityType;
  groups: AttributeGroup[];
  canEdit: boolean;
  onClose: () => void;
}) => {
  const queryClient = useQueryClient();
  const families = useQuery(familiesQuery(entityType.id));
  const attributes = useQuery(attributesQuery);
  const channels = useQuery(channelsQuery);

  const [label, setLabel] = useState('');
  const [error, setError] = useState<unknown>(null);
  const typeRequirements = useQuery(typeRequirementsQuery(entityType.id));
  const setTypeRequirements = useMutation({
    mutationFn: (requirements: { channel: string; attribute_id: string }[]) =>
      api.requirements.setForEntityType({
        workspace: WORKSPACE,
        id: entityType.id,
        requirements
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['requirements'] }),
    onError: setError
  });

  const create = useMutation({
    mutationFn: () =>
      api.families.create({
        workspace: WORKSPACE,
        entity_type_id: entityType.id,
        code: codeFromLabel(label),
        label
      }),
    onSuccess: async () => {
      setLabel('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['families'] });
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
        <DialogTitle>Families of {entityType.label}</DialogTitle>
        <DialogDescription>
          A family adds groups to the base groups, which are always included.
        </DialogDescription>
        <strong>Required in every family, per channel</strong>
        <RequirementsEditor
          attributes={(attributes.data ?? []).filter(attribute =>
            attribute.group_ids.some(id => entityType.base_group_ids.includes(id))
          )}
          channels={channels.data ?? []}
          value={typeRequirements.data ?? []}
          editable={canEdit && entityType.plugin === null}
          onChange={requirements => setTypeRequirements.mutate(requirements)}
        />
        <div className={styles.families}>
          {(families.data ?? []).map(family => (
            <FamilyRow
              key={family.id}
              entityType={entityType}
              family={family}
              groups={groups}
              attributes={attributes.data ?? []}
              channels={channels.data ?? []}
              canEdit={canEdit}
              onError={setError}
            />
          ))}
        </div>
        {canEdit && entityType.plugin === null && (
          <Form onSubmit={submit}>
            <Field>
              <FieldLabel>New family</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <DialogActions>
              <Button type="submit" disabled={create.isPending || codeFromLabel(label) === ''}>
                Add family
              </Button>
            </DialogActions>
          </Form>
        )}
        {(error !== null || families.error) && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(error ?? families.error)}
          </p>
        )}
        <DialogActions>
          <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
            Close
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};
