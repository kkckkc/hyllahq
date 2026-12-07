import type { Category } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from '@hyllahq/components/icons';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { currentUserQuery } from '../auth/session';
import { channelsQuery } from '../entities/entityTypeQueries';
import { SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { CategoryTreeDialog } from './CategoryDialog';
import { categoriesQuery, categoryTreesQuery } from './categoryQueries';
import { ancestorIds, flattenTree, pickTree } from './categoryTreeDraft';
import styles from './CategoriesLayout.module.css';

/** The categories of a tree, as a tree. A collapsed category hides everything below it. */
const CategoryTree = ({
  treeCode,
  categories,
  selectedId
}: {
  treeCode: string;
  categories: Category[];
  selectedId: string | undefined;
}) => {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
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
                  aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${category.label}`}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggle(category.id)}
                >
                  {isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}
                </button>
              ) : (
                <span className={styles.chevron} />
              )}
              <Link
                to="/category-trees/$treeCode/$categoryId"
                params={{ treeCode, categoryId: category.id }}
                className={`${secondaryLinkClass} ${styles.link}`}
              >
                {category.label}
              </Link>
            </div>
          );
        })}
    </>
  );
};

/** The secondary sidebar of the categories: a dropdown to pick the tree, and the tree itself. */
export const CategoriesLayout = () => {
  const navigate = useNavigate();
  const { treeCode, categoryId } = useParams({ strict: false });
  const { data: user } = useQuery(currentUserQuery);
  const trees = useQuery(categoryTreesQuery);
  const channels = useQuery(channelsQuery);
  const [creating, setCreating] = useState(false);
  const canEdit = user?.is_admin === true;

  const treeList = trees.data ?? [];
  const current = pickTree(treeList, treeCode);
  const categories = useQuery({
    ...categoriesQuery(current?.code ?? ''),
    enabled: current !== null
  });
  const items = treeList.map(tree => ({
    value: tree.code,
    label: tree.kind === 'master' ? `${tree.label} (master)` : tree.label
  }));

  return (
    <SecondaryLayout
      label="Categories"
      width="18rem"
      header={
        <div className={styles.picker}>
          {current && (
            <Select
              value={current.code}
              items={items}
              onValueChange={code =>
                code && navigate({ to: '/category-trees/$treeCode', params: { treeCode: code } })
              }
            >
              <SelectTrigger aria-label="Category tree" size="sm" />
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
              aria-label="New category tree"
              onClick={() => setCreating(true)}
            >
              <PlusIcon />
            </Button>
          )}
        </div>
      }
    >
      {current && (
        <CategoryTree
          // A fresh set of collapsed categories for each tree
          key={current.code}
          treeCode={current.code}
          categories={categories.data ?? []}
          selectedId={categoryId}
        />
      )}
      {creating && (
        <CategoryTreeDialog
          tree={null}
          hasMaster={treeList.some(tree => tree.kind === 'master')}
          channels={channels.data ?? []}
          onClose={() => setCreating(false)}
          onCreated={code =>
            navigate({ to: '/category-trees/$treeCode', params: { treeCode: code } })
          }
        />
      )}
    </SecondaryLayout>
  );
};
