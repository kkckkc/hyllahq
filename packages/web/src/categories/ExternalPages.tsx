import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { pathText } from './categoryPath';
import { categoryQuery, taxonomyUpdatesQuery } from './categoryQueries';
import { CategoryPicker } from './CategoryPicker';
import styles from './CategoryTreesPage.module.css';
import { TaxonomyImportDialog } from './TaxonomyImportDialog';

/** An imported taxonomy as a whole: its version, what changed, and finding a category in it. */
export const ExternalTreePage = ({ tree }: { tree: CategoryTree }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canEdit = useCan('schema.edit');
  const updates = useQuery(taxonomyUpdatesQuery(workspace, tree.code));
  const [dialog, setDialog] = useState<'import' | 'delete' | null>(null);

  const remove = useMutation({
    mutationFn: () => api.categoryTrees.delete({ workspace, tree: tree.code }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['categoryTrees'] });
      setDialog(null);
      await navigate({ to: '/$workspace/category-trees', params: { workspace } });
    }
  });

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('categories.importedTaxonomy')}
        title={tree.label}
        subtitle={t('categories.versionReadOnly', { version: tree.source_version ?? '' })}
      >
        {canEdit && (
          <>
            <Button
              variant="outline"
              tone="danger"
              onClick={() => {
                remove.reset();
                setDialog('delete');
              }}
            >
              {t('common.delete')}
            </Button>
            <Button onClick={() => setDialog('import')}>{t('categories.importNewVersion')}</Button>
          </>
        )}
      </PageHeader>
      {tree.retire_old_ids_on && (
        <p className={styles.muted}>
          {t('categories.oldIdsUntil', { date: format().date(tree.retire_old_ids_on) })}
        </p>
      )}
      <CategoryPicker
        tree={tree.code}
        label={t('categories.findCategory')}
        onPick={category =>
          void navigate({
            to: '/$workspace/category-trees/$treeCode/$categoryId',
            params: { workspace, treeCode: tree.code, categoryId: category.id }
          })
        }
      />
      {canEdit && (updates.data?.length ?? 0) > 0 && (
        <>
          <p className={styles.muted}>{t('categories.versionChanges')}</p>
          <ul className={styles.children}>
            {updates.data?.map(update => (
              <li key={update.id}>
                <Link
                  to="/$workspace/category-trees/$treeCode/updates/$updateId"
                  params={{ workspace, treeCode: tree.code, updateId: update.id }}
                >
                  {update.from_version} → {update.to_version}
                </Link>
                {' · '}
                {update.open > 0
                  ? t('categories.needDecision', { count: update.open })
                  : t('categories.nothingToDecide')}
              </li>
            ))}
          </ul>
        </>
      )}
      {dialog === 'import' && <TaxonomyImportDialog tree={tree} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={dialog === 'delete'}
        title={t('categories.delete3', { current: tree.label })}
        description={t('categories.deleteTaxonomy')}
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() => remove.mutate()}
        onClose={() => setDialog(null)}
      />
    </div>
  );
};

/** One category of an imported taxonomy. */
export const ExternalCategoryPage = ({
  tree,
  categoryId
}: {
  tree: CategoryTree;
  categoryId: string;
}) => {
  const workspace = useWorkspaceId();
  const category = useQuery(categoryQuery(workspace, categoryId));
  if (!category.data) {
    return (
      <p className={styles.empty} role={category.error ? 'alert' : undefined}>
        {category.error ? errorMessage(category.error) : ''}
      </p>
    );
  }
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={pathText([tree.label, ...category.data.path.slice(0, -1)])}
        title={category.data.label}
        subtitle={<code>{category.data.external_id}</code>}
      />
      {category.data.retired && <p role="status">{t('categories.retiredCategory')}</p>}
    </div>
  );
};
