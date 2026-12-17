import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { PageHeader } from '../routes/PageHeader';
import { CategoryDialog, CategoryTreeDialog } from './CategoryDialog';
import { categoriesQuery, categoryTreesQuery } from './categoryQueries';
import { ExternalTreePage } from './ExternalPages';
import { pickTree } from './categoryTreeDraft';
import styles from './CategoryTreesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = 'edit' | 'add' | 'delete' | null;

/** A category tree as a whole. Without a tree code, the master taxonomy. */
export const CategoryTreePage = ({ treeCode }: { treeCode?: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const trees = useQuery(categoryTreesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const canEdit = useCan('schema.edit');

  const treeList = trees.data ?? [];
  const current = pickTree(treeList, treeCode);
  const categories = useQuery({
    ...categoriesQuery(workspace, current?.code ?? ''),
    enabled: current !== null && current.source === null
  });

  const remove = useMutation({
    mutationFn: (code: string) => api.categoryTrees.delete({ workspace, tree: code }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['categoryTrees'] });
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      setDialog(null);
      await navigate({
        to: '/$workspace/category-trees',
        params: { workspace }
      });
    }
  });

  const failure = trees.error ?? categories.error;

  if (!current) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow={t('common.categories')} title={t('common.categories')} />
        {failure && <p role="alert">{errorMessage(failure)}</p>}
        {trees.data && <p className={styles.muted}>{t('categories.noCategoryTreesYetCreate')}</p>}
      </div>
    );
  }

  if (current.source) return <ExternalTreePage key={current.code} tree={current} />;

  const catalogLabel = (code: string) =>
    (catalogs.data ?? []).find(catalog => catalog.code === code)?.label ?? code;
  const usedBy = (channels.data ?? [])
    .filter(channel => channel.category_trees.some(link => link.tree_code === current.code))
    .map(channel => channel.label);
  const scope =
    current.kind === 'master'
      ? t('categories.masterTaxonomy')
      : current.catalog_code
        ? t('categories.catalogScope', { catalog: catalogLabel(current.catalog_code) })
        : t('categories.wholeWorkspace');
  const description =
    usedBy.length > 0 ? t('categories.scopeUsedBy', { scope, channels: usedBy.join(', ') }) : scope;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.categoryTree')}
        title={current.label}
        subtitle={
          <>
            {description} · <code>{current.code}</code>
          </>
        }
      >
        {canEdit && (
          <>
            <Button variant="outline" tone="neutral" onClick={() => setDialog('edit')}>
              {t('common.edit')}
            </Button>
            {current.kind !== 'master' && (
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
            )}
            <Button onClick={() => setDialog('add')}>{t('common.addCategory')}</Button>
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {categories.data &&
        (categories.data.length === 0 ? (
          <p className={styles.muted}>{t('categories.thisTreeIsEmpty')}</p>
        ) : (
          <p className={styles.muted}>
            {t('categories.categoriesSelectOneInThe', { total: categories.data.length })}
          </p>
        ))}
      {dialog === 'edit' && (
        <CategoryTreeDialog
          key={current.code}
          tree={current}
          hasMaster={treeList.some(tree => tree.kind === 'master')}
          catalogs={catalogs.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'add' && (
        <CategoryDialog
          treeCode={current.code}
          category={null}
          parentId={null}
          categories={categories.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
      <ConfirmDialog
        open={dialog === 'delete'}
        title={t('categories.delete3', { current: current.label })}
        description={t('categories.theTreeAndAllOf')}
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel={t('common.delete')}
        onConfirm={() => remove.mutate(current.code)}
        onClose={() => setDialog(null)}
      />
    </div>
  );
};
