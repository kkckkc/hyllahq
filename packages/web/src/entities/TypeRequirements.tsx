import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { channelsQuery, typeRequirementsQuery } from './entityTypeQueries';
import { RequirementsEditor } from './RequirementsEditor';

/** The attributes every family of an entity type must have, per channel. */
export const TypeRequirements = ({
  entityType,
  groups,
  canEdit
}: {
  entityType: EntityType;
  groups: AttributeGroup[];
  canEdit: boolean;
}) => {
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery);
  const channels = useQuery(channelsQuery);
  const requirements = useQuery(typeRequirementsQuery(entityType.id));
  const [error, setError] = useState<unknown>(null);

  const save = useMutation({
    mutationFn: (next: { channel: string; attribute_id: string }[]) =>
      api.requirements.setForEntityType({
        workspace: WORKSPACE,
        id: entityType.id,
        requirements: next
      }),
    onSuccess: () => {
      setError(null);
      return queryClient.invalidateQueries({ queryKey: ['requirements'] });
    },
    onError: setError
  });

  const failure = error ?? requirements.error;
  return (
    <Fieldset variant="section">
      <FieldsetLegend>Required in every family, per channel</FieldsetLegend>
      <RequirementsEditor
        attributes={(attributes.data ?? []).filter(attribute =>
          attribute.group_ids.some(id => entityType.base_group_ids.includes(id))
        )}
        groups={groups.filter(group => entityType.base_group_ids.includes(group.id))}
        channels={channels.data ?? []}
        value={requirements.data ?? []}
        editable={canEdit && entityType.plugin === null}
        onChange={next => save.mutate(next)}
      />
      {failure && (
        <p className={dialogStyles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
    </Fieldset>
  );
};
