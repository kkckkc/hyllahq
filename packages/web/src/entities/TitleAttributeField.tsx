import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { canBeTitleAttribute } from '@hyllahq/api-types/titleAttribute';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './EntityTypesPage.module.css';

const AUTOMATIC = 'automatic';
const keyOf = (attributeId: string | null) =>
  attributeId === null ? AUTOMATIC : `attribute:${attributeId}`;

/** Chooses the attribute that names the records of an entity type. Saved at once. */
export const TitleAttributeField = ({
  entityType,
  editable
}: {
  entityType: EntityType;
  editable: boolean;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery(workspace));
  const chosen = entityType.title_attribute_id;

  const save = useMutation({
    mutationFn: (title_attribute_id: string | null) =>
      api.entityTypes.setTitleAttribute({ workspace, id: entityType.id, title_attribute_id }),
    // Nearly every page shows titles
    onSuccess: () => queryClient.invalidateQueries()
  });

  const choices: { id: string | null; label: string }[] = [
    { id: null, label: t('entities.automaticTitle') },
    ...(attributes.data ?? []).filter(
      attribute =>
        // A choice that a plugin made unusable stays visible
        chosen === attribute.id ||
        (canBeTitleAttribute(attribute) &&
          (attribute.scope.kind === 'global' ||
            attribute.scope.kind === 'plugin' ||
            (attribute.scope.kind === 'entity_type' && attribute.scope.id === entityType.id)))
    )
  ];
  const items = choices.map(({ id, label }) => ({ value: keyOf(id), label }));
  const failure = attributes.error ?? save.error;

  return (
    <div className={styles.section}>
      <Field className={styles.iconField} disabled={!editable || save.isPending}>
        <FieldLabel>{t('entities.titleAttribute')}</FieldLabel>
        <Select
          items={items}
          value={keyOf(save.isPending ? save.variables : chosen)}
          onValueChange={value => {
            const choice = choices.find(({ id }) => keyOf(id) === value);
            if (choice && value !== keyOf(chosen)) save.mutate(choice.id);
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
        <FieldDescription>{t('entities.titleAttributeHint')}</FieldDescription>
      </Field>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
    </div>
  );
};
