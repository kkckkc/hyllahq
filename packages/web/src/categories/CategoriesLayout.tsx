import { format, t } from '../i18n/i18n';
import type { CategoryCounts } from '@hyllahq/api-types/categoriesContract';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { SecondaryCount, SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { CategorySearchResults, useCategorySearch } from './CategorySearch';
import { CategoryTree } from './CategoryTree';
import { categoriesQuery, categoryCountsQuery, categoryTreesQuery } from './categoryQueries';
import { pickTree } from './categoryTreeDraft';
import { ExternalTree } from './ExternalTree';
import { TreeBar } from './TreeBar';
import styles from './CategoriesLayout.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The records in no category of the tree, by entity type, each opening them in the record list. */
const Uncategorized = ({
  treeCode,
  counts
}: {
  treeCode: string;
  counts: CategoryCounts['uncategorized'];
}) => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  return counts.map(({ entity_type_id, count }) => (
    <div key={entity_type_id} className={styles.node}>
      <span className={styles.chevron} />
      <Link
        to="/$workspace/catalog/$entityTypeId"
        params={{ workspace, entityTypeId: entity_type_id }}
        search={{ uncategorized: treeCode }}
        className={`${secondaryLinkClass} ${styles.link} ${styles.uncategorized}`}
      >
        {counts.length === 1
          ? t('common.uncategorized')
          : t('categories.uncategorizedOfType', {
              type: entityTypes.data?.find(type => type.id === entity_type_id)?.label ?? '…'
            })}
      </Link>
      <SecondaryCount>{format().number(count)}</SecondaryCount>
    </div>
  ));
};

/**
 * The category trees: a bar to switch and add them with what waits for a decision, above the
 * secondary sidebar that holds the tree itself.
 */
export const CategoriesLayout = () => {
  const workspace = useWorkspaceId();
  const { treeCode, categoryId } = useParams({ strict: false });
  const trees = useQuery(categoryTreesQuery(workspace));

  const treeList = trees.data ?? [];
  const current = pickTree(treeList, treeCode);
  const categories = useQuery({
    ...categoriesQuery(workspace, current?.code ?? ''),
    // An imported taxonomy is too large to read whole
    enabled: current !== null && current.source === null
  });
  const canView = useCan('data.view');
  const search = useCategorySearch(current?.code ?? '');
  const counts = useQuery({
    ...categoryCountsQuery(workspace, current?.code ?? ''),
    enabled: canView && current !== null && current.source === null
  });

  return (
    <div className={styles.screen}>
      <TreeBar trees={treeList} current={current} search={search} />
      {/* The bar above holds what the heading would */}
      <SecondaryLayout label={t('common.categories')} header={false} width="15rem">
        {current && (
          // The way back to the tree as a whole, from any category of it
          <Link
            to="/$workspace/category-trees/$treeCode"
            params={{ workspace, treeCode: current.code }}
            activeOptions={{ exact: true }}
            className={`${secondaryLinkClass} ${styles.link} ${styles.overview}`}
            // The page of the master taxonomy is also at the address of all the trees
            data-current={treeCode === undefined ? 'true' : undefined}
          >
            {current.label}
          </Link>
        )}
        {current && (
          // A fresh set of collapsed categories for each tree
          <CategorySearchResults key={current.code} search={search} treeCode={current.code}>
            {current.source ? (
              <ExternalTree treeCode={current.code} selectedId={categoryId} />
            ) : (
              <>
                <CategoryTree
                  treeCode={current.code}
                  categories={categories.data ?? []}
                  counts={counts.data}
                  selectedId={categoryId}
                />
                {counts.data && (
                  <Uncategorized treeCode={current.code} counts={counts.data.uncategorized} />
                )}
              </>
            )}
          </CategorySearchResults>
        )}
      </SecondaryLayout>
    </div>
  );
};
