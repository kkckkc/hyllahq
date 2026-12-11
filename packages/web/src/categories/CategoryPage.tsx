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
  const categories = useQuery(categoriesQuery(workspace, treeCode));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const canEdit = useCan('schema.edit');

  const tree = trees.data?.find(candidate => candidate.code === treeCode);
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

  if (!tree || !category) {
    const failure = trees.error ?? categories.error;
    return (
      <p className={styles.empty} role={failure ? 'alert' : undefined}>
        {failure
          ? errorMessage(failure)
          : trees.data && categories.data
            ? 'This category does not exist.'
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
              Add child
            </Button>
            <Button variant="outline" tone="neutral" onClick={() => setDialog({ kind: 'edit' })}>
              Edit
            </Button>
            <Button
              variant="outline"
              tone="danger"
              onClick={() => {
                remove.reset();
                setDialog({ kind: 'delete' });
              }}
            >
              Delete
            </Button>
          </>
        )}
      </PageHeader>
      {children.length === 0 ? (
        <p className={styles.muted}>No child categories.</p>
      ) : (
        <>
          <p className={styles.muted}>Child categories</p>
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
        title={`Delete ${category.label}?`}
        description="Only a category without children and without placed entities can be deleted."
        error={remove.error ? errorMessage(remove.error) : undefined}
        pending={remove.isPending}
        confirmLabel="Delete"
        onConfirm={() => remove.mutate()}
        onClose={() => setDialog(null)}
      />
    </div>
  );
};
