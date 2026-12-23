import { useStructuralEdits } from '../changes/structuralEdits';
import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { CloseIcon, ChevronDownIcon, PlusIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { categoriesQuery, categoryTreesQuery } from '../categories/categoryQueries';
import { api } from '../lib/apiClient';
import { ChannelCategories } from './ChannelCategories';
import { assignableCategories, categoryPath, groupCategories } from './categoryGroups';
import styles from './ClassificationPanel.module.css';
import { CategoriesIcon, ClassificationSection, ErrorBanner } from './ClassificationSection';
import { entityCategoriesQuery, entityExclusionsQuery } from './entityClassificationQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The categories a record is assigned to, as chips per tree, with a picker for more. */
export const CategoriesPanel = ({ entityId, canEdit }: { entityId: string; canEdit: boolean }) => {
  const structural = useStructuralEdits();
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const [failure, setFailure] = useState<{
    message: string;
    retry: () => void;
  } | null>(null);
  const assigned = useQuery(entityCategoriesQuery(workspace, entityId));
  const exclusions = useQuery(entityExclusionsQuery(workspace, entityId));
  const trees = useQuery(categoryTreesQuery(workspace));
  // Imported taxonomies are searched, not listed: see ChannelCategories
  const ownTrees = (trees.data ?? []).filter(tree => tree.source === null);
  const perTree = useQueries({
    queries: ownTrees.map(tree => categoriesQuery(workspace, tree.code))
  });
  const all = perTree.flatMap(result => result.data ?? []);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['entities', 'categories', workspace, entityId] }),
      queryClient.invalidateQueries({ queryKey: ['entities', 'search', workspace] }),
      // The pages of the categories count and list their records
      queryClient.invalidateQueries({ queryKey: ['categories', workspace] })
    ]);
  const address = (categoryId: string) => ({
    workspace,
    id: entityId,
    category_id: categoryId
  });

  const add = useMutation({
    mutationFn: async (categoryId: string) => {
      if (structural)
        await structural.stage({
          kind: 'category.add',
          entity_id: entityId,
          category_id: categoryId
        });
      else await api.classification.add(address(categoryId));
    },
    onSuccess: () => {
      setFailure(null);
      return refresh();
    },
    onError: (error, categoryId) =>
      setFailure({
        message: t('catalog.couldntAdd', { errorMessage: errorMessage(error) }),
        retry: () => add.mutate(categoryId)
      })
  });
  const remove = useMutation({
    mutationFn: async (categoryId: string) => {
      if (structural)
        await structural.stage({
          kind: 'category.remove',
          entity_id: entityId,
          category_id: categoryId
        });
      else await api.classification.remove(address(categoryId));
    }
  });

  const removeWithUndo = async (categoryId: string, path: string) => {
    setFailure(null);
    try {
      await remove.mutateAsync(categoryId);
    } catch (error) {
      setFailure({
        message: t('catalog.couldntSaveRemovingFailedNothing2', {
          path,
          errorMessage: errorMessage(error)
        }),
        retry: () => void removeWithUndo(categoryId, path)
      });
      return;
    }
    await refresh();
    if (structural) return;
    toasts.add({
      title: t('catalog.removed', { path }),
      actionProps: {
        children: 'Undo',
        onClick: () => add.mutate(categoryId)
      }
    });
  };

  const groups = groupCategories(
    structural?.preview?.categories ?? assigned.data ?? [],
    ownTrees,
    all
  );
  const options = assignableCategories(
    structural?.preview?.categories ?? assigned.data ?? [],
    ownTrees,
    all
  );
  const ownCodes = new Set(ownTrees.map(tree => tree.code));
  const excluded = (structural?.preview?.excluded_categories ?? exclusions.data ?? []).filter(
    category => ownCodes.has(category.tree_code)
  );
  const total = groups.reduce((sum, group) => sum + group.categories.length, 0);
  const loadFailure =
    assigned.error ??
    exclusions.error ??
    trees.error ??
    perTree.find(result => result.error)?.error;

  return (
    <ClassificationSection
      id="categories-heading"
      icon={<CategoriesIcon />}
      title={t('common.categories')}
      count={t('catalog.categoryCount', { count: total })}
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
              {t('common.addCategory')}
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
          message={t('catalog.couldntLoadTheCategories', {
            errorMessage: errorMessage(loadFailure)
          })}
          actionLabel={t('catalog.retry')}
          onAction={() => {
            void assigned.refetch();
            void exclusions.refetch();
            void trees.refetch();
            for (const result of perTree) void result.refetch();
          }}
        />
      )}
      {failure && (
        <ErrorBanner
          message={failure.message}
          actionLabel={t('catalog.tryAgain')}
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
                {category.reason !== 'manual' && (
                  <span
                    className={styles.chipPrefix}
                    title={
                      category.reason === 'pinned'
                        ? t('categories.pinnedHint')
                        : t('categories.byRuleHint')
                    }
                  >
                    {category.reason === 'pinned' ? t('categories.pinned') : t('categories.byRule')}
                  </span>
                )}
                {canEdit && (
                  <button
                    type="button"
                    className={styles.iconButton}
                    title={t('common.remove')}
                    aria-label={t('catalog.remove2', { label: group.tree.label, path })}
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
      {excluded.length > 0 && (
        <div className={styles.treeRow}>
          <span className={styles.treeName} title={t('categories.excludedHint')}>
            {t('categories.excludedFrom')}
          </span>
          <div className={styles.chips}>
            {excluded.map(category => {
              const path = categoryPath(category, all);
              return (
                <span key={category.id} className={styles.chip}>
                  <span className={styles.chipText}>{path}</span>
                  {canEdit && (
                    <button
                      type="button"
                      className={styles.bannerAction}
                      aria-label={t('categories.restoreProduct', { product: path })}
                      disabled={add.isPending}
                      onClick={() => {
                        setFailure(null);
                        add.mutate(category.id);
                      }}
                    >
                      {t('categories.restore')}
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}
      {groups.length === 0 && !assigned.isPending && (
        <p className={styles.empty}>{t('catalog.thisRecordIsNotIn2')}</p>
      )}
      <ChannelCategories entityId={entityId} canEdit={canEdit} />
    </ClassificationSection>
  );
};
