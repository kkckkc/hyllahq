import { t } from '../i18n/i18n';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  attributeGroupsQuery,
  attributesQuery,
  errorMessage
} from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { channelsQuery, entityTypesQuery, familiesQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
import { FamilyRow } from './FamilyRow';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** One family of an entity type, edited inline. */
export const FamilyPage = ({
  entityTypeId,
  familyId
}: {
  entityTypeId: string;
  familyId: string;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canEdit = useCan('schema.edit');
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const families = useQuery(familiesQuery(workspace, entityTypeId));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const attributes = useQuery(attributesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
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
            ? t('entities.thisFamilyDoesNotExist')
            : ''}
      </p>
    );
  }

  return (
    <div className={styles.page}>
      {(entityTypes.error ?? families.error) && (
        <p role="alert">{errorMessage(entityTypes.error ?? families.error)}</p>
      )}
      <FamilyRow
        eyebrow={t('entities.familyOf', { entityType: entityType.label })}
        key={family.id}
        entityType={entityType}
        family={family}
        groups={groups.data ?? []}
        attributes={attributes.data ?? []}
        channels={channels.data ?? []}
        canEdit={canEdit}
        error={error}
        onError={setError}
        onDeleted={() =>
          navigate({
            to: '/$workspace/entity-types/$entityTypeId',
            params: { workspace, entityTypeId }
          })
        }
      />
    </div>
  );
};
