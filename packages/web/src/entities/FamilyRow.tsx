import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType, Family } from '@hyllahq/api-types/entityTypesContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { effectiveGroupIds } from './entityTypeDraft';
import { effectiveFamilyQuery, familyRequirementsQuery } from './entityTypeQueries';
import { RequirementsEditor } from './RequirementsEditor';
import styles from './EntityTypesPage.module.css';
import { GroupChecklist } from './GroupChecklist';

/** One family: its name, groups and per-channel requirements. */
export const FamilyRow = ({
  entityType,
  family,
  groups,
  attributes,
  channels,
  canEdit,
  onError,
  onDeleted
}: {
  entityType: EntityType;
  family: Family;
  groups: AttributeGroup[];
  attributes: Attribute[];
  channels: { code: string; label: string }[];
  canEdit: boolean;
  onError: (error: unknown) => void;
  /** Called after the family has been deleted */
  onDeleted?: () => void;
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
    onSuccess: async () => {
      await refresh();
      onDeleted?.();
    },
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
      <Fieldset>
        <FieldsetLegend>Required per channel</FieldsetLegend>
        <RequirementsEditor
          attributes={attributes.filter(attribute => inSet.has(attribute.id))}
          groups={groups.filter(group =>
            effectiveGroupIds(entityType.base_group_ids, family.group_ids).includes(group.id)
          )}
          channels={channels}
          value={own.data ?? []}
          inherited={(effective.data?.requirements ?? []).filter(r => r.inherited)}
          editable={canEdit && entityType.plugin === null}
          onChange={requirements => setRequirements.mutate(requirements)}
        />
      </Fieldset>
    </div>
  );
};
