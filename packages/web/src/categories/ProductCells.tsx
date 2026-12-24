import type { CategoryEntity } from '@hyllahq/api-types/categoriesContract';
import { TableCell, TableHead } from '@hyllahq/components/Table';
import { Link } from '@tanstack/react-router';
import { shownIdentifier } from '../catalog/shownIdentifier';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoryProducts.module.css';
import { pathText } from './categoryPath';

/** The headings of `ProductCells`. */
export const ProductHeads = () => (
  <>
    <TableHead>{t('common.name')}</TableHead>
    <TableHead>{t('categories.sku')}</TableHead>
    <TableHead>{t('categories.alsoIn')}</TableHead>
  </>
);

/**
 * What the lists of a category show of a record: its name, identifier and other categories. Those
 * of another tree than `treeCode` are named after their tree.
 */
export const ProductCells = ({ item, treeCode }: { item: CategoryEntity; treeCode: string }) => {
  const workspace = useWorkspaceId();
  const { entity, title, identifier } = item;
  return (
    <>
      <TableCell>
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{
            workspace,
            entityTypeId: entity.entity_type_id,
            entityId: entity.id
          }}
          className={styles.record}
        >
          {title}
        </Link>
        {item.variant && <span className={styles.variant}>{t('categories.variant')}</span>}
      </TableCell>
      <TableCell>
        <span className={styles.mono} title={entity.id}>
          {shownIdentifier(
            { id: entity.id, ...(identifier === undefined ? {} : { identifier }) },
            title
          )}
        </span>
      </TableCell>
      <TableCell>
        <span className={styles.others}>
          {item.also_in.map(other => (
            <Link
              key={other.id}
              to="/$workspace/category-trees/$treeCode/$categoryId"
              params={{
                workspace,
                treeCode: other.tree_code,
                categoryId: other.id
              }}
              className={styles.chip}
              title={pathText([other.tree_label, ...other.path])}
            >
              {other.tree_code !== treeCode && (
                <span className={styles.chipTree}>{other.tree_label}: </span>
              )}
              {other.path.at(-1)}
            </Link>
          ))}
          {item.also_in.length === 0 && <span className={styles.muted}>-</span>}
        </span>
      </TableCell>
    </>
  );
};
