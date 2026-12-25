import { useQuery } from '@tanstack/react-query';
import { attributeGroupsQuery } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { EntityTypeEditor } from './EntityTypeEditor';
import styles from './EntityTypesPage.module.css';

/** The editor of an entity type that does not exist yet; saving it creates the type. */
export const NewEntityTypePage = () => {
  const workspace = useWorkspaceId();
  const groups = useQuery(attributeGroupsQuery(workspace));
  const canEdit = useCan('schema.edit');
  if (!canEdit) return <p className={styles.empty}>{t('entities.thisEntityTypeDoesNot')}</p>;
  return (
    <div className={styles.page}>
      <EntityTypeEditor
        entityType={null}
        groups={groups.data ?? []}
        canEdit
        onNewFamily={() => {}}
      />
    </div>
  );
};
