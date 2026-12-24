import type { Category, CategoryEntity } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { PlusIcon, LinkOffIcon } from '@hyllahq/components/icons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AddProductsDialog } from './AddProductsDialog';
import styles from './CategoryProducts.module.css';
import { CATEGORY_PAGE_SIZE, categoryEntitiesQuery } from './categoryQueries';
import { OpenProductsButton } from './OpenProductsButton';
import { ProductCells, ProductHeads } from './ProductCells';

/** The records placed in a manual category itself, which can be added and removed here. */
export const CategoryProducts = ({ category }: { category: Category }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const heading = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const products = useQuery(categoryEntitiesQuery(workspace, category.id, page));
  const mayEdit = useCanSomewhere('data.edit');
  const mustPropose = useMustPropose().all;

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['categories', workspace] }),
      queryClient.invalidateQueries({ queryKey: ['entities'] })
    ]);
  };
  const address = (id: string) => ({ workspace, id, category_id: category.id });

  const restore = useMutation({
    mutationFn: (id: string) => api.classification.add(address(id)),
    onSuccess: refresh
  });
  const remove = useMutation({
    mutationFn: ({ entity }: CategoryEntity) => api.classification.remove(address(entity.id)),
    onMutate: () => restore.reset(),
    onSuccess: async (_, { entity, title }) => {
      toasts.add({
        title: t('categories.productRemoved', { product: title, category: category.label }),
        actionProps: {
          children: t('categories.undo'),
          onClick: () => restore.mutate(entity.id)
        }
      });
      // The button that had the focus goes away with its row
      heading.current?.focus();
      await refresh();
    }
  });

  const items = products.data?.items ?? [];
  const total = products.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / CATEGORY_PAGE_SIZE));
  // The last record of the last page was removed
  if (products.data && page > pages) setPage(pages);
  const first = (page - 1) * CATEGORY_PAGE_SIZE + 1;
  const last = Math.min(page * CATEGORY_PAGE_SIZE, total);
  const failure = products.error ?? remove.error ?? restore.error;
  const removable = items.some(item => item.editable);

  return (
    <section className={styles.section} aria-labelledby="category-products">
      <div className={styles.header}>
        <h2 id="category-products" ref={heading} tabIndex={-1} className={styles.title}>
          {t('common.products')}
        </h2>
        <div className={styles.headerActions}>
          <OpenProductsButton categoryId={category.id} />
          {mayEdit && !mustPropose && (
            <Button variant="outline" tone="neutral" size="sm" onClick={() => setAdding(true)}>
              <PlusIcon />
              {t('categories.addProducts')}
            </Button>
          )}
        </div>
      </div>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {products.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {products.data && total === 0 && <p className={styles.muted}>{t('categories.noProducts')}</p>}
      {items.length > 0 && (
        <>
          <Table aria-labelledby="category-products">
            <TableHeader>
              <TableRow>
                <ProductHeads />
                {removable && <TableHead align="end">{t('common.actions')}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map(item => {
                const { entity, title } = item;
                return (
                  <TableRow key={entity.id}>
                    <ProductCells item={item} treeCode={category.tree_code} />
                    {removable && (
                      <TableCell align="end">
                        {item.editable && (
                          <Button
                            variant="ghost"
                            tone="neutral"
                            size="sm"
                            aria-label={t('categories.removeProduct', { product: title })}
                            title={t('common.remove')}
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(item)}
                          >
                            <LinkOffIcon />
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className={styles.pager}>
            <span className={styles.muted}>{t('common.of', { first, last, total })}</span>
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t('common.previous')}
            </Button>
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              {t('common.next')}
            </Button>
          </div>
        </>
      )}
      {adding && (
        <AddProductsDialog
          category={category}
          onAdded={async () => {
            setPage(1);
            await refresh();
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
};
