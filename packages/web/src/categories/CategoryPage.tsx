import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { PageHeader } from '../routes/PageHeader';
import { CategoryDialog } from './CategoryDialog';
import { categoriesQuery, categoryTreesQuery } from './categoryQueries';
import { ancestorIds } from './categoryTreeDraft';
import { ChannelMappingsCard } from './ChannelMappingsCard';
import { ExternalCategoryPage } from './ExternalPages';
import styles from './CategoryTreesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { kind: 'edit' } | { kind: 'addChild' } | { kind: 'delete' } | null;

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
      <PageHeader
        eyebrow={[tree.label, ...path].join(' / ')}
        title={category.label}
        subtitle={<code>{category.code}</code>}
      >
        {canEdit && (
          <>
            <Button
              variant="outline"
              tone="neutral"
              onClick={() => setDialog({ kind: 'addChild' })}
            >
              {t('categories.addChild')}
            </Button>
            <Button variant="outline" tone="neutral" onClick={() => setDialog({ kind: 'edit' })}>
              {t('common.edit')}
            </Button>
            <Button
              variant="outline"
              tone="danger"
              onClick={() => {
                remove.reset();
                setDialog({ kind: 'delete' });
              }}
            >
              {t('common.delete')}
            </Button>
          </>
        )}
      </PageHeader>
      {children.length === 0 ? (
        <p className={styles.muted}>{t('categories.noChildCategories')}</p>
      ) : (
        <>
          <p className={styles.muted}>{t('categories.childCategories')}</p>
          <ul className={styles.children}>
            {children.map(child => (
              <li key={child.id}>
                <Link
                  to="/$workspace/category-trees/$treeCode/$categoryId"
                  params={{ workspace, treeCode, categoryId: child.id }}
                >
                  {child.label}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <ChannelMappingsCard key={category.id} categoryId={category.id} />
      {dialog?.kind === 'edit' && (
        <CategoryDialog
          key={`edit-${category.id}`}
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
