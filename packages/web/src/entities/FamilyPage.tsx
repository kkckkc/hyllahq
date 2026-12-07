import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  attributeGroupsQuery,
  attributesQuery,
  errorMessage
} from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { PageHeader } from '../routes/PageHeader';
import { channelsQuery, entityTypesQuery, familiesQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
import { FamilyRow } from './FamilyRow';

/** One family of an entity type, edited inline. */
export const FamilyPage = ({
  entityTypeId,
  familyId
}: {
  entityTypeId: string;
  familyId: string;
}) => {
  const navigate = useNavigate();
  const { data: user } = useQuery(currentUserQuery);
  const entityTypes = useQuery(entityTypesQuery);
  const families = useQuery(familiesQuery(entityTypeId));
  const groups = useQuery(attributeGroupsQuery);
  const attributes = useQuery(attributesQuery);
  const channels = useQuery(channelsQuery);
  const [error, setError] = useState<unknown>(null);

  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const family = families.data?.find(candidate => candidate.id === familyId);
  const failure = error ?? entityTypes.error ?? families.error;

  if (!entityType || !family) {
    return (
      <p className={styles.empty} role={failure ? 'alert' : undefined}>
        {failure
          ? errorMessage(failure)
          : entityTypes.data && families.data
            ? 'This family does not exist.'
            : ''}
      </p>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={`Family of ${entityType.label}`}
        title={family.label}
        subtitle={<code>{family.code}</code>}
      />
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <FamilyRow
        key={family.id}
        entityType={entityType}
        family={family}
        groups={groups.data ?? []}
        attributes={attributes.data ?? []}
        channels={channels.data ?? []}
        canEdit={user?.is_admin === true}
        onError={setError}
        onDeleted={() => navigate({ to: '/entity-types/$entityTypeId', params: { entityTypeId } })}
      />
    </div>
  );
};
