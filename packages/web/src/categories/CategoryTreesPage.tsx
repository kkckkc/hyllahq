import type { Category } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { categoriesQuery, categoryTreesQuery } from './categoryQueries';
import { flattenTree } from './categoryTreeDraft';
import { CategoryDialog, CategoryTreeDialog } from './CategoryDialog';
import styles from './CategoryTreesPage.module.css';

type Dialogs =
  | { kind: 'tree'; edit: boolean }
  | { kind: 'category'; category: Category | null; parentId: string | null }
  | null;

export const CategoryTreesPage = () => {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const trees = useQuery(categoryTreesQuery);
  const channels = useQuery({
    queryKey: ['channels', WORKSPACE],
    queryFn: () => api.channels.list({ workspace: WORKSPACE })
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const canEdit = user?.is_admin === true;

  const treeList = trees.data ?? [];
  const current = treeList.find(tree => tree.code === selected) ?? treeList[0] ?? null;
  const categories = useQuery({
    ...categoriesQuery(current?.code ?? ''),
    enabled: current !== null
  });
  const categoryList = categories.data ?? [];
  const rows = flattenTree(categoryList);
  const channelLabel = new Map((channels.data ?? []).map(channel => [channel.code, channel.label]));

  const remove = useMutation({
    mutationFn: (request: { kind: 'category'; id: string } | { kind: 'tree'; code: string }) =>
      request.kind === 'category'
        ? api.categories.delete({ workspace: WORKSPACE, id: request.id })
        : api.categoryTrees.delete({ workspace: WORKSPACE, tree: request.code }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['categoryTrees'] });
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
    }
  });

  const failure = trees.error ?? categories.error ?? remove.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Model"
        title="Category trees"
        subtitle={trees.data ? `${trees.data.length} trees` : undefined}
      >
        {canEdit && (
          <Button onClick={() => setDialog({ kind: 'tree', edit: false })}>New tree</Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {trees.data?.length === 0 && (
        <p className={styles.muted}>
          No category trees yet. Create the master taxonomy first, then a tree for each channel or
          retailer.
        </p>
      )}
      {treeList.length > 0 && (
        <div className={styles.trees} role="tablist" aria-label="Category trees">
          {treeList.map(tree => (
            <Button
              key={tree.code}
              role="tab"
              aria-selected={tree.code === current?.code}
              variant={tree.code === current?.code ? 'solid' : 'outline'}
              tone={tree.code === current?.code ? 'primary' : 'neutral'}
              size="sm"
              onClick={() => setSelected(tree.code)}
            >
              {tree.label}
              {tree.kind === 'master' ? ' (master)' : ''}
            </Button>
          ))}
        </div>
      )}
      {current && (
        <>
          <div className={styles.name}>
            <span className={styles.muted}>
              {current.kind === 'master'
                ? 'Master taxonomy'
                : current.channel_code
                  ? `Channel: ${channelLabel.get(current.channel_code) ?? current.channel_code}`
                  : 'Not tied to a channel'}
            </span>
            <code className={styles.code}>{current.code}</code>
            {canEdit && (
              <span className={styles.actions}>
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  onClick={() => setDialog({ kind: 'tree', edit: true })}
                >
                  Edit tree
                </Button>
                {current.kind !== 'master' && (
                  <Button
                    variant="ghost"
                    tone="danger"
                    size="sm"
                    onClick={() => remove.mutate({ kind: 'tree', code: current.code })}
                  >
                    Delete tree
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => setDialog({ kind: 'category', category: null, parentId: null })}
                >
                  Add category
                </Button>
              </span>
            )}
          </div>
          {categories.data?.length === 0 && <p className={styles.muted}>This tree is empty.</p>}
          {rows.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Category</TableHead>
                  {canEdit && <TableHead />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ category, depth }) => (
                  <TableRow key={category.id}>
                    <TableCell>
                      <span className={styles.name} style={{ paddingLeft: `${depth * 1.25}rem` }}>
                        {category.label}
                        <code className={styles.code}>{category.code}</code>
                      </span>
                    </TableCell>
                    {canEdit && (
                      <TableCell>
                        <span className={styles.actions}>
                          <Button
                            variant="ghost"
                            tone="neutral"
                            size="sm"
                            onClick={() =>
                              setDialog({ kind: 'category', category: null, parentId: category.id })
                            }
                          >
                            Add child
                          </Button>
                          <Button
                            variant="ghost"
                            tone="neutral"
                            size="sm"
                            onClick={() =>
                              setDialog({ kind: 'category', category, parentId: null })
                            }
                          >
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            tone="danger"
                            size="sm"
                            onClick={() => remove.mutate({ kind: 'category', id: category.id })}
                          >
                            Delete
                          </Button>
                        </span>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
      {dialog?.kind === 'tree' && (
        <CategoryTreeDialog
          key={dialog.edit ? (current?.code ?? 'edit') : 'new'}
          tree={dialog.edit ? current : null}
          hasMaster={treeList.some(tree => tree.kind === 'master')}
          channels={channels.data ?? []}
          onClose={() => setDialog(null)}
          onCreated={setSelected}
        />
      )}
      {dialog?.kind === 'category' && current && (
        <CategoryDialog
          key={dialog.category?.id ?? `new-${dialog.parentId ?? 'root'}`}
          treeCode={current.code}
          category={dialog.category}
          parentId={dialog.parentId}
          categories={categoryList}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
