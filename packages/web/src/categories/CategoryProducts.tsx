import type { Category, CategoryEntity } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { PlusIcon, TrashIcon } from '@hyllahq/components/icons';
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
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { shownIdentifier } from '../catalog/shownIdentifier';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AddProductsDialog } from './AddProductsDialog';
import styles from './CategoryProducts.module.css';
import { pathText } from './categoryPath';
import { CATEGORY_PAGE_SIZE, categoryEntitiesQuery } from './categoryQueries';

/** The records placed in the category itself, which can be added and removed here. */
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
  // The records of a smart category follow its criteria
  const manual = category.rule === null;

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
  const removable = manual && items.some(item => item.editable);

  return (
    <section className={styles.section} aria-labelledby="category-products">
      <div className={styles.header}>
        <h2 id="category-products" ref={heading} tabIndex={-1} className={styles.title}>
          {t('common.products')}
        </h2>
        {manual && mayEdit && !mustPropose && (
          <Button variant="outline" tone="neutral" size="sm" onClick={() => setAdding(true)}>
            <PlusIcon />
            {t('categories.addProducts')}
          </Button>
        )}
      </div>
      <p className={styles.muted}>{t('categories.productsHint')}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {products.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {products.data && total === 0 && <p className={styles.muted}>{t('categories.noProducts')}</p>}
      {items.length > 0 && (
        <>
          <Table aria-labelledby="category-products">
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.name')}</TableHead>
                <TableHead>{t('categories.sku')}</TableHead>
                <TableHead>{t('categories.alsoIn')}</TableHead>
                {removable && <TableHead align="end">{t('common.actions')}</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map(item => {
                const { entity, title, identifier } = item;
                return (
                  <TableRow key={entity.id}>
                    <TableCell>
                      <Link
                        to="/$workspace/catalog/$entityTypeId/$entityId"
                        params={{
                          workspace,
                          entityTypeId: entity.entity_type_id,
                          entityId: entity.id
                        }}
                        className={styles.record}
                      >
                        {title}
                      </Link>
                      {item.variant && (
                        <span className={styles.variant}>{t('categories.variant')}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className={styles.mono} title={entity.id}>
                        {shownIdentifier(
                          { id: entity.id, ...(identifier === undefined ? {} : { identifier }) },
                          title
                        )}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className={styles.others}>
                        {item.also_in.map(other => (
                          <Link
                            key={other.id}
                            to="/$workspace/category-trees/$treeCode/$categoryId"
                            params={{
                              workspace,
                              treeCode: other.tree_code,
                              categoryId: other.id
                            }}
                            className={styles.record}
                            title={pathText([other.tree_label, ...other.path])}
                          >
                            {other.path.at(-1)}
                          </Link>
                        ))}
                        {item.also_in.length === 0 && <span className={styles.muted}>-</span>}
                      </span>
                    </TableCell>
                    {removable && (
                      <TableCell align="end">
                        {item.editable && (
                          <Button
                            variant="ghost"
                            tone="danger"
                            size="sm"
                            aria-label={t('categories.removeProduct', { product: title })}
                            title={t('common.remove')}
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(item)}
                          >
                            <TrashIcon />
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
