import { useQuery } from '@tanstack/react-query';
import { Navigate, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { EntityTypeEditor } from './EntityTypeEditor';
import { FamilyDialog } from './FamilyDialog';
import { entityTypesQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';

/** The first entity type, or a hint when there is none. */
export const EntityTypesIndexPage = () => {
  const entityTypes = useQuery(entityTypesQuery);
  const first = entityTypes.data?.[0];
  if (first) {
    return (
      <Navigate to="/entity-types/$entityTypeId" params={{ entityTypeId: first.id }} replace />
    );
  }
  return (
    <p className={styles.empty}>
      {entityTypes.error
        ? errorMessage(entityTypes.error)
        : entityTypes.data
          ? 'No entity types yet.'
          : ''}
    </p>
  );
};

/** One entity type: its details and the requirements of all its families. */
export const EntityTypePage = ({ entityTypeId }: { entityTypeId: string }) => {
  const navigate = useNavigate();
  const [addingFamily, setAddingFamily] = useState(false);
  const entityTypes = useQuery(entityTypesQuery);
  const groups = useQuery(attributeGroupsQuery);
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const canEdit = useCan('schema.edit');
  const failure = entityTypes.error ?? groups.error;

  if (!entityType) {
    return (
      <p className={styles.empty} role={failure ? 'alert' : undefined}>
        {failure
          ? errorMessage(failure)
          : entityTypes.data
            ? 'This entity type does not exist.'
            : ''}
      </p>
    );
  }

  return (
    <div className={styles.page}>
      {/* A fresh editor for each entity type */}
      <EntityTypeEditor
        key={entityType.id}
        entityType={entityType}
        groups={groups.data ?? []}
        canEdit={canEdit}
        onNewFamily={() => setAddingFamily(true)}
      />
      {addingFamily && (
        <FamilyDialog
          entityTypeId={entityType.id}
          onCreated={family =>
            navigate({
              to: '/entity-types/$entityTypeId/families/$familyId',
              params: { entityTypeId: entityType.id, familyId: family.id }
            })
          }
          onClose={() => setAddingFamily(false)}
        />
      )}
    </div>
  );
};
