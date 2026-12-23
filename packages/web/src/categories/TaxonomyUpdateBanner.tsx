import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import { useQueries } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { taxonomyUpdatesQuery } from './categoryQueries';
import styles from './TaxonomyUpdateBanner.module.css';

/**
 * The imported taxonomies whose newest versions leave something to decide. Shown on every tree, as
 * it is the mappings of the other trees that are affected.
 */
export const TaxonomyUpdateBanner = ({ trees }: { trees: CategoryTree[] }) => {
  const workspace = useWorkspaceId();
  const { updateId } = useParams({ strict: false });
  const imported = trees.filter(tree => tree.source !== null);
  const updates = useQueries({
    queries: imported.map(tree => taxonomyUpdatesQuery(workspace, tree.code))
  });
  // The updates are listed newest first
  const waiting = imported.flatMap((tree, index) => {
    const update = updates[index]?.data?.find(({ open }) => open > 0);
    return update && update.id !== updateId ? [{ tree, update }] : [];
  });

  return (
    <div role="status" className={styles.banners}>
      {waiting.map(({ tree, update }) => (
        <p key={tree.code} className={styles.banner}>
          <span>
            <strong>
              {t('categories.newVersionOf', { taxonomy: tree.label, version: update.to_version })}
            </strong>{' '}
            {t('categories.needDecision', { count: update.open })}
          </span>
          <Link
            to="/$workspace/category-trees/$treeCode/updates/$updateId"
            params={{ workspace, treeCode: tree.code, updateId: update.id }}
            className={styles.review}
          >
            {t('categories.reviewUpdate', { taxonomy: tree.label })}
          </Link>
        </p>
      ))}
    </div>
  );
};
