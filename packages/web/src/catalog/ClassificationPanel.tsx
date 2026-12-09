import { CategoriesPanel } from './CategoriesPanel';
import styles from './ClassificationPanel.module.css';
import { IdentifiersPanel } from './IdentifiersPanel';
import { RelationsPanel } from './RelationsPanel';

/** How a record is classified, linked and identified. */
export const ClassificationPanel = ({
  entityId,
  entityTitle,
  entityTypeCode,
  canEdit
}: {
  entityId: string;
  entityTitle: string;
  entityTypeCode: string;
  canEdit: boolean;
}) => (
  <div className={styles.panel}>
    <div className={styles.column}>
      <CategoriesPanel entityId={entityId} canEdit={canEdit} />
      <IdentifiersPanel entityId={entityId} canEdit={canEdit} />
    </div>
    <div className={`${styles.column} ${styles.wide}`}>
      <RelationsPanel
        entityId={entityId}
        entityTitle={entityTitle}
        entityTypeCode={entityTypeCode}
        canEdit={canEdit}
      />
    </div>
  </div>
);
