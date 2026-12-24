import type { Category, CategoryMember } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { PlusIcon } from '@hyllahq/components/icons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AddProductsDialog } from './AddProductsDialog';
import styles from './CategoryProducts.module.css';
import { CATEGORY_PAGE_SIZE, categoryMembersQuery } from './categoryQueries';
import { OpenProductsButton } from './OpenProductsButton';
import { ProductCells, ProductHeads } from './ProductCells';

type State = 'included' | 'excluded';

const reasonText = (reason: CategoryMember['reason']) =>
  reason === 'pinned'
    ? { label: t('categories.pinned'), hint: t('categories.pinnedHint') }
    : reason === 'excluded'
      ? { label: t('categories.excluded'), hint: t('categories.excludedHint') }
      : { label: t('categories.byRule'), hint: t('categories.byRuleHint') };

/** What can be done to a record in the list, by why it is there. */
const actionText = (reason: CategoryMember['reason'], product: string) =>
  reason === 'pinned'
    ? { label: t('categories.unpin'), name: t('categories.unpinProduct', { product }) }
    : reason === 'excluded'
      ? { label: t('categories.restore'), name: t('categories.restoreProduct', { product }) }
      : { label: t('categories.exclude'), name: t('categories.excludeProduct', { product }) };

/** The records of a smart category with why each is there, those excluded, and changing both. */
export const SmartCategoryProducts = ({ category }: { category: Category }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>('included');
  const [pages, setPages] = useState<Record<State, number>>({ included: 1, excluded: 1 });
  const [adding, setAdding] = useState(false);
  const included = useQuery(
    categoryMembersQuery(workspace, category.id, 'included', pages.included)
  );
  const excluded = useQuery(
    categoryMembersQuery(workspace, category.id, 'excluded', pages.excluded)
  );
  // Where every change must be proposed, that is done on the record
  const mustPropose = useMustPropose().all;
  const canAdd = useCanSomewhere('data.edit') && !mustPropose;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['categories'] });
    await queryClient.invalidateQueries({ queryKey: ['entities'] });
  };
  const change = useMutation({
    mutationFn: async ({ entity, reason }: CategoryMember) => {
      const address = { workspace, id: entity.id, category_id: category.id };
      if (reason === 'excluded') await api.classification.add(address);
      else await api.classification.remove(address);
    },
    // Also when it failed: someone else may have changed the record
    onSettled: refresh
  });

  const panel = (shown: State, members: typeof included, empty: string) => {
    const items = members.data?.items ?? [];
    const total = members.data?.total ?? 0;
    const page = pages[shown];
    const first = (page - 1) * CATEGORY_PAGE_SIZE + 1;
    const last = Math.min(page * CATEGORY_PAGE_SIZE, total);
    const goTo = (next: number) => setPages({ ...pages, [shown]: next });
    return (
      <TabsPanel value={shown}>
        {members.error && <p role="alert">{errorMessage(members.error)}</p>}
        {members.data && total === 0 && <p className={styles.muted}>{empty}</p>}
        {items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <ProductHeads />
                <TableHead>{t('categories.reason')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map(item => {
                const reason = reasonText(item.reason);
                const action = actionText(item.reason, item.title);
                return (
                  <TableRow key={item.entity.id}>
                    <ProductCells item={item} treeCode={category.tree_code} />
                    <TableCell title={reason.hint}>{reason.label}</TableCell>
                    <TableCell align="end">
                      {item.editable && (
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          aria-label={action.name}
                          disabled={change.isPending}
                          onClick={() => change.mutate(item)}
                        >
                          {action.label}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {(total > CATEGORY_PAGE_SIZE || page > 1) && (
          <div className={styles.pager}>
            {items.length > 0 && (
              <span className={styles.muted}>{t('common.of', { first, last, total })}</span>
            )}
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={page <= 1}
              onClick={() => goTo(page - 1)}
            >
              {t('common.previous')}
            </Button>
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={last >= total}
              onClick={() => goTo(page + 1)}
            >
              {t('common.next')}
            </Button>
          </div>
        )}
      </TabsPanel>
    );
  };

  const tab = (value: State, label: string, members: typeof included) => (
    <Tab value={value}>
      {members.data ? t('categories.tabCount', { label, count: members.data.total }) : label}
    </Tab>
  );

  return (
    <section className={styles.section} aria-labelledby="category-products">
      <div className={styles.header}>
        <h2 id="category-products" className={styles.title}>
          {t('common.products')}
        </h2>
        <div className={styles.headerActions}>
          <OpenProductsButton categoryId={category.id} />
          {canAdd && (
            <Button variant="outline" tone="neutral" size="sm" onClick={() => setAdding(true)}>
              <PlusIcon />
              {t('categories.addProducts')}
            </Button>
          )}
        </div>
      </div>
      {change.error && <p role="alert">{errorMessage(change.error)}</p>}
      <Tabs value={state} onValueChange={value => setState(value as State)}>
        <TabsList className={styles.tabList}>
          {tab('included', t('categories.included'), included)}
          {tab('excluded', t('categories.excluded'), excluded)}
        </TabsList>
        {panel('included', included, t('categories.noProducts'))}
        {panel('excluded', excluded, t('categories.noExcludedProducts'))}
      </Tabs>
      {adding && (
        <AddProductsDialog category={category} onAdded={refresh} onClose={() => setAdding(false)} />
      )}
    </section>
  );
};
