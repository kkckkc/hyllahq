import { format, t } from '../i18n/i18n';
import type { Category, CategoryCounts } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from '@hyllahq/components/icons';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { SecondaryCount, SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { CategoryTreeDialog } from './CategoryDialog';
import { CategoryLink } from './CategoryLink';
import { CategorySearch } from './CategorySearch';
import { categoriesQuery, categoryCountsQuery, categoryTreesQuery } from './categoryQueries';
import { ancestorIds, countsByCategory, flattenTree, pickTree } from './categoryTreeDraft';
import { ExternalTree } from './ExternalTree';
import { TaxonomyImportDialog } from './TaxonomyImportDialog';
import styles from './CategoriesLayout.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The categories of a tree, as a tree. A collapsed category hides everything below it. */
const CategoryTree = ({
  treeCode,
  categories,
  counts,
  selectedId
}: {
  treeCode: string;
  categories: Category[];
  /** Left out until they have loaded, which the tree does not wait for */
  counts: CategoryCounts | undefined;
  selectedId: string | undefined;
}) => {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const totals = countsByCategory(counts?.categories ?? []);
  const parents = new Map(categories.map(category => [category.id, category.parent_id]));
  const withChildren = new Set(categories.flatMap(category => category.parent_id ?? []));
  // The path to the selected category is always open, so that it can be seen
  const open = new Set(selectedId ? ancestorIds(categories, selectedId) : []);

  const hidden = (category: Category) => {
    const seen = new Set<string>();
    let parent = category.parent_id;
    while (parent !== null && !seen.has(parent)) {
      if (collapsed.has(parent) && !open.has(parent)) return true;
      seen.add(parent);
      parent = parents.get(parent) ?? null;
    }
    return false;
  };

  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  };

  return (
    <>
      {flattenTree(categories)
        .filter(({ category }) => !hidden(category))
        .map(({ category, depth }) => {
          const isCollapsed = collapsed.has(category.id) && !open.has(category.id);
          return (
            <div
              key={category.id}
              className={styles.node}
              style={{ paddingLeft: `${depth * 0.875}rem` }}
            >
              {withChildren.has(category.id) ? (
                <button
                  type="button"
                  className={styles.chevron}
                  aria-label={t(isCollapsed ? 'categories.expand' : 'categories.collapse', {
                    category: category.label
                  })}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggle(category.id)}
                >
                  {isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}
                </button>
              ) : (
                <span className={styles.chevron} />
              )}
              <CategoryLink
                treeCode={treeCode}
                categoryId={category.id}
                selected={category.id === selectedId}
              >
                {category.label}
              </CategoryLink>
              {counts && (
                <SecondaryCount>{format().number(totals.get(category.id) ?? 0)}</SecondaryCount>
              )}
            </div>
          );
        })}
    </>
  );
};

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

/** The secondary sidebar of the categories: a dropdown to pick the tree, and the tree itself. */
export const CategoriesLayout = () => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const { treeCode, categoryId } = useParams({ strict: false });
  const trees = useQuery(categoryTreesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const [creating, setCreating] = useState(false);
  const canEdit = useCan('schema.edit');

  const treeList = trees.data ?? [];
  const current = pickTree(treeList, treeCode);
  const categories = useQuery({
    ...categoriesQuery(workspace, current?.code ?? ''),
    // An imported taxonomy is too large to read whole
    enabled: current !== null && current.source === null
  });
  const canView = useCan('data.view');
  const counts = useQuery({
    ...categoryCountsQuery(workspace, current?.code ?? ''),
    enabled: canView && current !== null && current.source === null
  });
  const [importing, setImporting] = useState(false);
  const items = treeList.map(tree => ({
    value: tree.code,
    label: tree.kind === 'master' ? `${tree.label} (master)` : tree.label
  }));

  return (
    <SecondaryLayout
      label={t('common.categories')}
      width="15rem"
      header={
        <div className={styles.picker}>
          {current && (
            <Select
              value={current.code}
              items={items}
              onValueChange={code =>
                code &&
                navigate({
                  to: '/$workspace/category-trees/$treeCode',
                  params: { workspace, treeCode: code }
                })
              }
            >
              <SelectTrigger aria-label={t('common.categoryTree')} size="sm" />
              <SelectContent>
                {items.map(item => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {canEdit && (
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              aria-label={t('categories.newCategoryTree')}
              onClick={() => setCreating(true)}
            >
              <PlusIcon />
            </Button>
          )}
          {canEdit && (
            <Button variant="ghost" tone="neutral" size="sm" onClick={() => setImporting(true)}>
              {t('categories.import')}
            </Button>
          )}
        </div>
      }
    >
      {current && (
        // A fresh search and set of collapsed categories for each tree
        <CategorySearch key={current.code} treeCode={current.code}>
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
        </CategorySearch>
      )}
      {importing && (
        <TaxonomyImportDialog
          tree={null}
          onClose={() => setImporting(false)}
          onImported={code =>
            void navigate({
              to: '/$workspace/category-trees/$treeCode',
              params: { workspace, treeCode: code }
            })
          }
        />
      )}
      {creating && (
        <CategoryTreeDialog
          tree={null}
          hasMaster={treeList.some(tree => tree.kind === 'master')}
          catalogs={catalogs.data ?? []}
          onClose={() => setCreating(false)}
          onCreated={code =>
            navigate({
              to: '/$workspace/category-trees/$treeCode',
              params: { workspace, treeCode: code }
            })
          }
        />
      )}
    </SecondaryLayout>
  );
};
