import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import {
  canBePrimaryIdentifier,
  type IdentifierType,
  type PrimaryIdentifier
} from '@hyllahq/api-types/identifierTypes';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './EntityTypesPage.module.css';

const NONE = 'none';

const keyOf = (identifier: PrimaryIdentifier | null) => {
  if (identifier === null) return NONE;
  return identifier.kind === 'attribute'
    ? `attribute:${identifier.attribute_id}`
    : `identifier_type:${identifier.code}`;
};

/** Chooses what identifies the records of an entity type instead of their id. Part of its draft. */
export const PrimaryIdentifierField = ({
  entityType,
  value,
  identifierTypes,
  hiddenIds,
  disabled,
  editable,
  onChange
}: {
  entityType: EntityType;
  value: PrimaryIdentifier | null;
  /** The identifier types of the draft, which can include some not saved yet */
  identifierTypes: readonly IdentifierType[];
  /** The attributes the draft of the type hides */
  hiddenIds: readonly string[];
  disabled: boolean;
  editable: boolean;
  onChange: (identifier: PrimaryIdentifier | null) => void;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const chosen = value;

  const choices: { identifier: PrimaryIdentifier | null; label: string }[] = [
    { identifier: null, label: t('entities.noPrimaryIdentifier') },
    ...(attributes.data ?? [])
      .filter(
        attribute =>
          // A choice that a plugin made unusable stays visible
          (chosen?.kind === 'attribute' && chosen.attribute_id === attribute.id) ||
          (canBePrimaryIdentifier(attribute) &&
            !hiddenIds.includes(attribute.id) &&
            (attribute.scope.kind === 'global' ||
              attribute.scope.kind === 'plugin' ||
              (attribute.scope.kind === 'entity_type' && attribute.scope.id === entityType.id)))
      )
      .map(attribute => ({
        identifier: { kind: 'attribute' as const, attribute_id: attribute.id },
        label: t('entities.primaryIdentifierAttribute', { label: attribute.label })
      })),
    ...identifierTypes.map(({ code, label }) => ({
      identifier: { kind: 'identifier_type' as const, code },
      label: t('entities.primaryIdentifierType', { label })
    }))
  ];
  const items = choices.map(({ identifier, label }) => ({ value: keyOf(identifier), label }));
  const failure = attributes.error;

  return (
    <div className={styles.section}>
      <Field disabled={!editable || disabled}>
        <FieldLabel>{t('entities.primaryIdentifier')}</FieldLabel>
        <Select
          items={items}
          value={keyOf(chosen)}
          onValueChange={value => {
            const choice = choices.find(({ identifier }) => keyOf(identifier) === value);
            if (choice && value !== keyOf(chosen)) onChange(choice.identifier);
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
