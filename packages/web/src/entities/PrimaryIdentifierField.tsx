import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { canBePrimaryIdentifier, type PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { entityTypesQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';

const NONE = 'none';

const keyOf = (identifier: PrimaryIdentifier | null) => {
  if (identifier === null) return NONE;
  return identifier.kind === 'attribute'
    ? `attribute:${identifier.attribute_id}`
    : `identifier_type:${identifier.code}`;
};

/** Chooses what identifies the records of an entity type instead of their id. Saved at once. */
export const PrimaryIdentifierField = ({
  entityType,
  editable
}: {
  entityType: EntityType;
  editable: boolean;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery(workspace));
  const chosen = entityType.primary_identifier;

  const save = useMutation({
    mutationFn: (primary_identifier: PrimaryIdentifier | null) =>
      api.entityTypes.setPrimaryIdentifier({ workspace, id: entityType.id, primary_identifier }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: entityTypesQuery(workspace).queryKey }),
        queryClient.invalidateQueries({ queryKey: ['entities'] })
      ])
  });

  const choices: { identifier: PrimaryIdentifier | null; label: string }[] = [
    { identifier: null, label: t('entities.noPrimaryIdentifier') },
    ...(attributes.data ?? [])
      .filter(
        attribute =>
          // A choice that a plugin made unusable stays visible
          (chosen?.kind === 'attribute' && chosen.attribute_id === attribute.id) ||
          (canBePrimaryIdentifier(attribute) &&
            (attribute.scope.kind === 'global' ||
              attribute.scope.kind === 'plugin' ||
              (attribute.scope.kind === 'entity_type' && attribute.scope.id === entityType.id)))
      )
      .map(attribute => ({
        identifier: { kind: 'attribute' as const, attribute_id: attribute.id },
        label: t('entities.primaryIdentifierAttribute', { label: attribute.label })
      })),
    ...entityType.identifier_types.map(({ code, label }) => ({
      identifier: { kind: 'identifier_type' as const, code },
      label: t('entities.primaryIdentifierType', { label })
    }))
  ];
  const items = choices.map(({ identifier, label }) => ({ value: keyOf(identifier), label }));
  const failure = attributes.error ?? save.error;

  return (
    <div className={styles.section}>
      <Field className={styles.iconField} disabled={!editable || save.isPending}>
        <FieldLabel>{t('entities.primaryIdentifier')}</FieldLabel>
        <Select
          items={items}
          value={keyOf(save.isPending ? save.variables : chosen)}
          onValueChange={value => {
            const choice = choices.find(({ identifier }) => keyOf(identifier) === value);
            if (choice && value !== keyOf(chosen)) save.mutate(choice.identifier);
          }}
        >
          <SelectTrigger />
          <SelectContent>
            {items.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>{t('entities.primaryIdentifierHint')}</FieldDescription>
      </Field>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
    </div>
  );
};
