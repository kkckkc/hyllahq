import { useQuery } from '@tanstack/react-query';
import { Button } from '@hyllahq/components/Button';
import { Navigate, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { PageHeader } from '../routes/PageHeader';
import { EntityTypeForm } from './EntityTypeForm';
import { FamilyDialog } from './FamilyDialog';
import { entityTypesQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
import { TypeRequirements } from './TypeRequirements';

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

export const NewEntityTypePage = () => {
  const navigate = useNavigate();
  const groups = useQuery(attributeGroupsQuery);
  return (
    <div className={styles.page}>
      <PageHeader eyebrow="Entity types" title="New entity type" />
      <EntityTypeForm
        entityType={null}
        groups={groups.data ?? []}
        onSaved={saved =>
          navigate({ to: '/entity-types/$entityTypeId', params: { entityTypeId: saved.id } })
        }
      />
    </div>
  );
};

/** One entity type: its details and the requirements of all its families. */
export const EntityTypePage = ({ entityTypeId }: { entityTypeId: string }) => {
  const navigate = useNavigate();
  const [addingFamily, setAddingFamily] = useState(false);
  const { data: user } = useQuery(currentUserQuery);
  const entityTypes = useQuery(entityTypesQuery);
  const groups = useQuery(attributeGroupsQuery);
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const canEdit = user?.is_admin === true;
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
      <PageHeader
        eyebrow="Entity type"
        title={entityType.label}
        subtitle={
          <>
            <code>{entityType.code}</code> · {entityType.plugin ?? 'Custom'}
          </>
        }
      >
        {canEdit && entityType.plugin === null && (
          <Button onClick={() => setAddingFamily(true)}>New family</Button>
        )}
      </PageHeader>
      {/* A fresh form for each entity type */}
      <EntityTypeForm key={entityType.id} entityType={entityType} groups={groups.data ?? []} />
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
      <TypeRequirements
        key={`requirements-${entityType.id}`}
        entityType={entityType}
        groups={groups.data ?? []}
        canEdit={canEdit}
      />
    </div>
  );
};
