import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { useQuery } from '@tanstack/react-query';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { entityTypesQuery } from './entityTypeQueries';

/** The identifier types of one entity type or, without one, of all of them, each code once. */
export const identifierTypesOf = (entityTypes: readonly EntityType[], entityTypeId?: string) => {
  const types = entityTypes
    .filter(type => entityTypeId === undefined || type.id === entityTypeId)
    .flatMap(type => type.identifier_types);
  return [...new Map(types.map(type => [type.code, type])).values()];
};

/** Chooses which system identifiers belong to, among the identifier types that are defined. */
export const IdentifierSystemSelect = ({
  label,
  value,
  onChange,
  entityTypeId,
  placeholder,
  className,
  unmapped
}: {
  label: string;
  value: string;
  onChange: (system: string) => void;
  /** Only the identifier types of this entity type */
  entityTypeId?: string | undefined;
  /** What no choice is called */
  placeholder?: string;
  className?: string | undefined;
  /** Marks that a choice is still to be made */
  unmapped?: boolean;
}) => {
  const entityTypes = useQuery(entityTypesQuery(useWorkspaceId()));
  const types = identifierTypesOf(entityTypes.data ?? [], entityTypeId);
  const known = value === '' || types.some(type => type.code === value);
  return (
    <ChoiceSelect
      label={label}
      value={value}
      className={className}
      unmapped={unmapped ?? false}
      items={[
        { value: '', label: placeholder ?? t('transfers.choose') },
        ...types.map(type => ({ value: type.code, label: `${type.label} (${type.code})` })),
        // What was saved before stays visible
        ...(known
          ? []
          : [
              {
                value,
                label: entityTypes.data
                  ? t('entities.undefinedIdentifierType', { code: value })
                  : value
              }
            ])
      ]}
      onChange={onChange}
    />
  );
};
