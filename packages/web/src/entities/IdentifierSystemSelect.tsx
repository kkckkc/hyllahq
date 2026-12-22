import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { useQuery } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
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
  value,
  onChange,
  entityTypeId,
  placeholder,
  ...props
}: Omit<ComponentProps<'select'>, 'value' | 'onChange'> & {
  value: string;
  onChange: (system: string) => void;
  /** Only the identifier types of this entity type */
  entityTypeId?: string;
  /** What no choice is called */
  placeholder?: string;
}) => {
  const entityTypes = useQuery(entityTypesQuery(useWorkspaceId()));
  const types = identifierTypesOf(entityTypes.data ?? [], entityTypeId);
  const known = value === '' || types.some(type => type.code === value);
  return (
    <select {...props} value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{placeholder ?? t('transfers.choose')}</option>
      {types.map(({ code, label }) => (
        <option key={code} value={code}>
          {label} ({code})
        </option>
      ))}
      {/* What was saved before stays visible */}
      {!known && (
        <option value={value}>
          {entityTypes.data ? t('entities.undefinedIdentifierType', { code: value }) : value}
        </option>
      )}
    </select>
  );
};
