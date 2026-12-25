import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { canBeTitleAttribute } from '@hyllahq/api-types/titleAttribute';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './EntityTypesPage.module.css';

const AUTOMATIC = 'automatic';
const keyOf = (attributeId: string | null) =>
  attributeId === null ? AUTOMATIC : `attribute:${attributeId}`;

/** Chooses the attribute that names the records of an entity type. Part of its draft. */
export const TitleAttributeField = ({
  entityType,
  value,
  hiddenIds,
  disabled,
  editable,
  onChange
}: {
  entityType: EntityType;
  /** The attribute chosen, or null for an automatic title */
  value: string | null;
  /** The attributes the draft of the type hides */
  hiddenIds: readonly string[];
  disabled: boolean;
  editable: boolean;
  onChange: (attributeId: string | null) => void;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const chosen = value;

  const choices: { id: string | null; label: string }[] = [
    { id: null, label: t('entities.automaticTitle') },
    ...(attributes.data ?? []).filter(
      attribute =>
        // A choice that a plugin made unusable stays visible
        chosen === attribute.id ||
        (canBeTitleAttribute(attribute) &&
          !hiddenIds.includes(attribute.id) &&
          (attribute.scope.kind === 'global' ||
            attribute.scope.kind === 'plugin' ||
            (attribute.scope.kind === 'entity_type' && attribute.scope.id === entityType.id)))
    )
  ];
  const items = choices.map(({ id, label }) => ({ value: keyOf(id), label }));
  const failure = attributes.error;

  return (
    <div className={styles.section}>
      <Field disabled={!editable || disabled}>
        <FieldLabel>{t('entities.titleAttribute')}</FieldLabel>
        <Select
          items={items}
          value={keyOf(chosen)}
          onValueChange={value => {
            const choice = choices.find(({ id }) => keyOf(id) === value);
            if (choice && value !== keyOf(chosen)) onChange(choice.id);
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
