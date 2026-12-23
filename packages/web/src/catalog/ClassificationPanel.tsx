import { AiClassificationSuggestions } from '../ai/AiClassificationSuggestions';
import { CatalogsPanel } from './CatalogsPanel';
import { CategoriesPanel } from './CategoriesPanel';
import styles from './ClassificationPanel.module.css';
import { IdentifiersPanel } from './IdentifiersPanel';
import { RelationsPanel } from './RelationsPanel';

/** How a record is classified, linked and identified. */
export const ClassificationPanel = ({
  entityId,
  entityTitle,
  entityTypeCode,
  canEdit,
  canBeCategorized,
  isVariant
}: {
  entityId: string;
  entityTitle: string;
  entityTypeCode: string;
  canEdit: boolean;
  /** Whether records of the type can be placed in categories */
  canBeCategorized: boolean;
  isVariant: boolean;
}) => (
  <div className={styles.panel}>
    <div className={styles.column}>
      <CatalogsPanel entityId={entityId} canEdit={canEdit} inherited={isVariant} />
      {canBeCategorized && <CategoriesPanel entityId={entityId} canEdit={canEdit} />}
      {!isVariant && (
        <AiClassificationSuggestions
          entityId={entityId}
          canEdit={canEdit}
          canBeCategorized={canBeCategorized}
        />
      )}
      <IdentifiersPanel entityId={entityId} entityTypeCode={entityTypeCode} canEdit={canEdit} />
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
