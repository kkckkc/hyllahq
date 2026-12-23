import type { Category } from '@hyllahq/api-types/categoriesContract';
import { ChevronDownIcon, ChevronRightIcon } from '@hyllahq/components/icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoriesLayout.module.css';
import { CategoryLink } from './CategoryLink';
import { categoryChildrenQuery, categoryQuery } from './categoryQueries';

type Selection = {
  selectedId: string | undefined;
  /** The categories above the selected one, which are opened so that it can be seen */
  openIds: ReadonlySet<string>;
};

const Node = ({
  category,
  depth,
  selection
}: {
  category: Category & { has_children: boolean };
  depth: number;
  selection: Selection;
}) => {
  const [open, setOpen] = useState(false);
  // Opened rather than shown as open, so that it stays open when another category is selected
  if (!open && selection.openIds.has(category.id)) setOpen(true);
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
        <CategoryLink
          treeCode={category.tree_code}
          categoryId={category.id}
          selected={category.id === selection.selectedId}
        >
          {category.retired ? <s>{category.label}</s> : category.label}
        </CategoryLink>
      </div>
      {open && (
        <Level
          treeCode={category.tree_code}
          parentId={category.id}
          depth={depth + 1}
          selection={selection}
        />
      )}
    </>
  );
};

const Level = ({
  treeCode,
  parentId,
  depth,
  selection
}: {
  treeCode: string;
  parentId: string | null;
  depth: number;
  selection: Selection;
}) => {
  const workspace = useWorkspaceId();
  const children = useQuery(categoryChildrenQuery(workspace, treeCode, parentId));
  return (children.data ?? []).map(category => (
    <Node key={category.id} category={category} depth={depth} selection={selection} />
  ));
};

/** An imported taxonomy, read a level at a time as it is opened. */
export const ExternalTree = ({
  treeCode,
  selectedId
}: {
  treeCode: string;
  selectedId: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const selected = useQuery({
    ...categoryQuery(workspace, selectedId ?? ''),
    enabled: selectedId !== undefined
  });
  const openIds = new Set(selected.data?.path_ids.slice(0, -1));
  return (
    <Level treeCode={treeCode} parentId={null} depth={0} selection={{ selectedId, openIds }} />
  );
};
