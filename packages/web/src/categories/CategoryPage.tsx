import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { CriteriaProblems } from './CriteriaProblems';
import { CategoryDialog } from './CategoryDialog';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { categoriesQuery, categoryTreesQuery } from './categoryQueries';
import { CategoryProducts } from './CategoryProducts';
import { SmartCategoryProducts } from './SmartCategoryProducts';
import { CategoryStats } from './CategoryStats';
import { ChildCategories } from './ChildCategories';
import { ancestorIds } from './categoryTreeDraft';
import { ChannelMappingsCard } from './ChannelMappingsCard';
import { ExternalCategoryPage } from './ExternalPages';
import { MappedFrom } from './MappedFrom';
import styles from './CategoryTreesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs =
  | { kind: 'rename' }
  | { kind: 'move' }
  | { kind: 'criteria' }
  | { kind: 'addChild' }
  | { kind: 'delete' }
  | null;

/** One category of a tree, with what can be done to it. */
export const CategoryPage = ({
  treeCode,
  categoryId
}: {
  treeCode: string;
  categoryId: string;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const trees = useQuery(categoryTreesQuery(workspace));
  const tree = trees.data?.find(candidate => candidate.code === treeCode);
  const categories = useQuery({
    ...categoriesQuery(workspace, treeCode),
    enabled: tree !== undefined && tree.source === null
  });
  const [dialog, setDialog] = useState<Dialogs>(null);
  const canEdit = useCan('schema.edit');

  const categoryList = categories.data ?? [];
  const category = categoryList.find(candidate => candidate.id === categoryId);

  const remove = useMutation({
    mutationFn: () => api.categories.delete({ workspace, id: categoryId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search'] });
      setDialog(null);
      await navigate({
        to: '/$workspace/category-trees/$treeCode',
        params: { workspace, treeCode }
      });
    }
  });

  if (tree?.source) {
    return <ExternalCategoryPage key={categoryId} tree={tree} categoryId={categoryId} />;
  }

  if (!tree || !category) {
    const failure = trees.error ?? categories.error;
    return (
      <p className={styles.empty} role={failure ? 'alert' : undefined}>
        {failure
          ? errorMessage(failure)
          : trees.data && categories.data
            ? t('categories.thisCategoryDoesNotExist')
            : ''}
      </p>
    );
  }

  const byId = new Map(categoryList.map(candidate => [candidate.id, candidate]));
  const path = ancestorIds(categoryList, category.id)
    .reverse()
    .flatMap(id => byId.get(id)?.label ?? []);
  const children = categoryList.filter(candidate => candidate.parent_id === category.id);

  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div className={styles.headingTitles}>
          <div className={styles.crumbs}>{[tree.label, ...path].join(' › ')}</div>
          <h1 className={styles.headingTitle}>{category.label}</h1>
          <code className={styles.headingCode}>{category.code}</code>
        </div>
        <div className={styles.headingActions}>
          {canEdit && (
            <>
              <Button
                variant="outline"
                tone="neutral"
                onClick={() => setDialog({ kind: 'rename' })}
              >
                {t('categories.rename')}
              </Button>
              <Button variant="outline" tone="neutral" onClick={() => setDialog({ kind: 'move' })}>
                {t('categories.move')}
              </Button>
              <Menu>
                <MenuTrigger
                  render={
                    <Button variant="outline" tone="neutral" aria-label={t('common.moreActions')} />
                  }
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <circle cx="5" cy="12" r="1.6" />
                    <circle cx="12" cy="12" r="1.6" />
                    <circle cx="19" cy="12" r="1.6" />
                  </svg>
                </MenuTrigger>
                <MenuContent align="end">
                  <MenuItem onClick={() => setDialog({ kind: 'criteria' })}>
                    {category.criteria ? t('categories.editCriteria') : t('categories.makeSmart')}
                  </MenuItem>
                  <MenuItem onClick={() => setDialog({ kind: 'addChild' })}>
                    {t('categories.addChild')}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    tone="danger"
                    onClick={() => {
                      remove.reset();
                      setDialog({ kind: 'delete' });
                    }}
                  >
                    {t('common.delete')}
                  </MenuItem>
                </MenuContent>
              </Menu>
            </>
          )}
        </div>
      </header>
      {category.criteria && (
        <p className={styles.muted}>
          <strong>{t('categories.byRule')}</strong>:{' '}
          <CriteriaSummary criteria={category.criteria} />. {t('categories.byRuleHint')}
        </p>
      )}
      {category.criteria && <CriteriaProblems categoryId={category.id} />}
      <CategoryStats key={`stats-${category.id}`} categoryId={category.id} />
      <ChannelMappingsCard key={category.id} categoryId={category.id} />
      <MappedFrom key={`mapped-${category.id}`} categoryId={category.id} />
      {category.criteria === null ? (
        <CategoryProducts key={`products-${category.id}`} category={category} />
      ) : (
        <SmartCategoryProducts key={`products-${category.id}`} category={category} />
      )}
      <ChildCategories treeCode={treeCode} categories={children} />
      {(dialog?.kind === 'rename' || dialog?.kind === 'move' || dialog?.kind === 'criteria') && (
        <CategoryDialog
          key={`${dialog.kind}-${category.id}`}
          mode={dialog.kind}
          treeCode={treeCode}
          category={category}
          parentId={null}
          categories={categoryList}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'addChild' && (
        <CategoryDialog
          key={`child-${category.id}`}
          treeCode={treeCode}
          category={null}
          parentId={category.id}
          categories={categoryList}
          onClose={() => setDialog(null)}
        />
      )}
      <ConfirmDialog
        open={dialog?.kind === 'delete'}
        title={t('categories.delete2', { category: category.label })}
        description={t('categories.onlyACategoryWithoutChildren')}
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() => remove.mutate()}
        onClose={() => setDialog(null)}
      />
    </div>
  );
};
