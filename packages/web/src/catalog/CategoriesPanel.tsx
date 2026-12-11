import { Button } from '@hyllahq/components/Button';
import { CloseIcon, ChevronDownIcon, PlusIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { categoriesQuery, categoryTreesQuery } from '../categories/categoryQueries';
import { api } from '../lib/apiClient';
import { assignableCategories, groupCategories } from './categoryGroups';
import styles from './ClassificationPanel.module.css';
import {
  CategoriesIcon,
  ClassificationSection,
  countLabel,
  ErrorBanner
} from './ClassificationSection';
import { entityCategoriesQuery } from './entityClassificationQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The categories a record is assigned to, as chips per tree, with a picker for more. */
export const CategoriesPanel = ({ entityId, canEdit }: { entityId: string; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const [failure, setFailure] = useState<{
    message: string;
    retry: () => void;
  } | null>(null);
  const assigned = useQuery(entityCategoriesQuery(workspace, entityId));
  const trees = useQuery(categoryTreesQuery(workspace));
  const perTree = useQueries({
    queries: (trees.data ?? []).map(tree => categoriesQuery(workspace, tree.code))
  });
  const all = perTree.flatMap(result => result.data ?? []);

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ['entities', 'categories', workspace, entityId]
    });
  const address = (categoryId: string) => ({
    workspace,
    id: entityId,
    category_id: categoryId
  });

  const add = useMutation({
    mutationFn: (categoryId: string) => api.classification.add(address(categoryId)),
    onSuccess: () => {
      setFailure(null);
      return refresh();
    },
    onError: (error, categoryId) =>
      setFailure({
        message: `Couldn't add: ${errorMessage(error)}`,
        retry: () => add.mutate(categoryId)
      })
  });
  const remove = useMutation({
    mutationFn: (categoryId: string) => api.classification.remove(address(categoryId))
  });

  const removeWithUndo = async (categoryId: string, path: string) => {
    setFailure(null);
    try {
      await remove.mutateAsync(categoryId);
    } catch (error) {
      setFailure({
        message: `Couldn't save: removing ${path} failed (${errorMessage(error)}). Nothing was changed.`,
        retry: () => void removeWithUndo(categoryId, path)
      });
      return;
    }
    await refresh();
    toasts.add({
      title: `Removed ${path}`,
      actionProps: {
        children: 'Undo',
        onClick: () => add.mutate(categoryId)
      }
    });
  };

  const groups = groupCategories(assigned.data ?? [], trees.data ?? [], all);
  const options = assignableCategories(assigned.data ?? [], trees.data ?? [], all);
  const total = assigned.data?.length ?? 0;
  const loadFailure = assigned.error ?? trees.error ?? perTree.find(result => result.error)?.error;

  return (
    <ClassificationSection
      id="categories-heading"
      icon={<CategoriesIcon />}
      title="Categories"
      count={countLabel(total, 'category', 'categories')}
      actions={
        canEdit && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="outline"
                  tone="neutral"
                  size="sm"
                  disabled={options.length === 0 || add.isPending}
                />
              }
            >
              <PlusIcon />
              Add category
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuContent align="end">
              {options.map(option => (
                <MenuItem
                  key={option.id}
                  onClick={() => {
                    setFailure(null);
                    add.mutate(option.id);
                  }}
                >
                  <span className={styles.menuOption}>
                    <span className={styles.dot} style={{ '--dot': option.colour } as never} />
                    <span>
                      <span className={styles.optionTree}>{option.tree} › </span>
                      {option.path}
                    </span>
                  </span>
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )
      }
    >
      {loadFailure && (
        <ErrorBanner
          message={`Couldn't load the categories: ${errorMessage(loadFailure)}`}
          actionLabel="Retry"
          onAction={() => {
            void assigned.refetch();
            void trees.refetch();
            for (const result of perTree) void result.refetch();
          }}
        />
      )}
      {failure && (
        <ErrorBanner
          message={failure.message}
          actionLabel="Try again"
          onAction={() => {
            const { retry } = failure;
            setFailure(null);
            retry();
          }}
        />
      )}
      {groups.map(group => (
        <div key={group.tree.code} className={styles.treeRow}>
          <span className={styles.treeName}>
            <span className={styles.dot} style={{ '--dot': group.colour } as never} />
            {group.tree.label}
          </span>
          <div className={styles.chips}>
            {group.categories.map(({ category, path, prefix, leaf }) => (
              <span key={category.id} className={styles.chip} data-editable={canEdit || undefined}>
                <span className={styles.chipText}>
                  <span className={styles.chipPrefix}>{prefix}</span>
                  <span className={styles.chipLeaf}>{leaf}</span>
                </span>
                {canEdit && (
                  <button
                    type="button"
                    className={styles.iconButton}
                    title="Remove"
                    aria-label={`Remove ${group.tree.label} › ${path}`}
                    onClick={() =>
                      void removeWithUndo(category.id, `${group.tree.label} › ${path}`)
                    }
                  >
                    <CloseIcon />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      ))}
      {groups.length === 0 && !assigned.isPending && (
        <p className={styles.empty}>This record is not in any category.</p>
      )}
    </ClassificationSection>
  );
};
