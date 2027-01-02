import { t } from '../i18n/i18n';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { EntityTypeEditor } from './EntityTypeEditor';
import { FamilyDialog } from './FamilyDialog';
import { entityTypesQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The first entity type, or a hint when there is none. */
export const EntityTypesIndexPage = () => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const first = entityTypes.data?.[0];
  if (first) {
    return (
      <Navigate
        to="/$workspace/entity-types/$entityTypeId"
        params={{ workspace, entityTypeId: first.id }}
        replace
      />
    );
  }
  return (
    <p className={styles.empty}>
      {entityTypes.error
        ? errorMessage(entityTypes.error)
        : entityTypes.data
          ? t('entities.noEntityTypesYet')
          : ''}
    </p>
  );
};

/** One entity type: its details and the requirements of all its families. */
export const EntityTypePage = ({
  entityTypeId,
  tab
}: {
  entityTypeId: string;
  /** The tab to open on; the first when left out */
  tab?: 'quality' | undefined;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const [addingFamily, setAddingFamily] = useState(false);
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  const canEdit = useCan('schema.edit');
  const failure = entityTypes.error ?? groups.error;

  if (!entityType) {
    return (
      <p className={styles.empty} role={failure ? 'alert' : undefined}>
        {failure
          ? errorMessage(failure)
          : entityTypes.data
            ? t('entities.thisEntityTypeDoesNot')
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
        initialTab={tab ?? 'general'}
        onNewFamily={() => setAddingFamily(true)}
      />
      {addingFamily && (
        <FamilyDialog
          entityTypeId={entityType.id}
          onCreated={family =>
            navigate({
              to: '/$workspace/entity-types/$entityTypeId/families/$familyId',
              params: {
                workspace,
                entityTypeId: entityType.id,
                familyId: family.id
              }
            })
          }
          onClose={() => setAddingFamily(false)}
        />
      )}
    </div>
  );
};
