import type { Category } from '@hyllahq/api-types/categoriesContract';
import { ChevronDownIcon, ChevronRightIcon } from '@hyllahq/components/icons';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { secondaryLinkClass } from '../routes/SecondaryLayout';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoriesLayout.module.css';
import { categoryChildrenQuery } from './categoryQueries';

const Node = ({
  category,
  depth
}: {
  category: Category & { has_children: boolean };
  depth: number;
}) => {
  const workspace = useWorkspaceId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className={styles.node} style={{ paddingLeft: `${depth * 0.875}rem` }}>
        {category.has_children ? (
          <button
            type="button"
            className={styles.chevron}
            aria-label={t(open ? 'categories.collapse' : 'categories.expand', {
              category: category.label
            })}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          </button>
        ) : (
          <span className={styles.chevron} />
        )}
        <Link
          to="/$workspace/category-trees/$treeCode/$categoryId"
          params={{ workspace, treeCode: category.tree_code, categoryId: category.id }}
          className={`${secondaryLinkClass} ${styles.link}`}
        >
          {category.retired ? <s>{category.label}</s> : category.label}
        </Link>
      </div>
      {open && (
        <ExternalTree treeCode={category.tree_code} parentId={category.id} depth={depth + 1} />
      )}
    </>
  );
};

/** An imported taxonomy, read a level at a time as it is opened. */
export const ExternalTree = ({
  treeCode,
  parentId = null,
  depth = 0
}: {
  treeCode: string;
  parentId?: string | null;
  depth?: number;
}) => {
  const workspace = useWorkspaceId();
  const children = useQuery(categoryChildrenQuery(workspace, treeCode, parentId));
  return (children.data ?? []).map(category => (
    <Node key={category.id} category={category} depth={depth} />
  ));
};
