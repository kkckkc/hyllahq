import type { Category, CategoryMember, CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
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
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { AddProductsDialog } from './AddProductsDialog';
import { categoryMembersQuery, MEMBER_PAGE_SIZE } from './categoryQueries';
import styles from './SmartCategoryProducts.module.css';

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
export const SmartCategoryProducts = ({
  category,
  rule
}: {
  category: Category;
  rule: CategoryRule;
}) => {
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
  const mayWrite = !useMustPropose().all;
  const canAdd = useCanSomewhere('data.edit') && mayWrite;

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['categories'] });
    await queryClient.invalidateQueries({ queryKey: ['entities'] });
  };
  const change = useMutation({
    mutationFn: async ({ id, reason }: CategoryMember) => {
      const address = { workspace, id, category_id: category.id };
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
    const first = (page - 1) * MEMBER_PAGE_SIZE + 1;
    const last = Math.min(page * MEMBER_PAGE_SIZE, total);
    const goTo = (next: number) => setPages({ ...pages, [shown]: next });
    return (
      <TabsPanel value={shown}>
        {members.error && (
          <p className={styles.error} role="alert">
            {errorMessage(members.error)}
          </p>
        )}
        {members.data && total === 0 && <p className={styles.family}>{empty}</p>}
        {items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('categories.product')}</TableHead>
                <TableHead>{t('common.family')}</TableHead>
                <TableHead>{t('categories.reason')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map(item => {
                const name = item.title ?? item.id;
                const reason = reasonText(item.reason);
                const action = actionText(item.reason, name);
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Link
                        to="/$workspace/catalog/$entityTypeId/$entityId"
                        params={{ workspace, entityTypeId: item.entity_type_id, entityId: item.id }}
                      >
                        {name}
                      </Link>
                    </TableCell>
                    <TableCell>{item.family_label}</TableCell>
                    <TableCell title={reason.hint}>{reason.label}</TableCell>
                    <TableCell className={styles.action}>
                      {item.editable && mayWrite && (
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
        {(total > MEMBER_PAGE_SIZE || page > 1) && (
          <div className={styles.pager}>
            {items.length > 0 && (
              <span className={styles.family}>{t('common.of', { first, last, total })}</span>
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
      <div className={styles.head}>
        <h2 id="category-products" className={styles.title}>
          {t('categories.products')}
        </h2>
        {canAdd && (
          <Button size="sm" onClick={() => setAdding(true)}>
            {t('categories.addProducts')}
          </Button>
        )}
      </div>
      {change.error && (
        <p className={styles.error} role="alert">
          {errorMessage(change.error)}
        </p>
      )}
      <Tabs value={state} onValueChange={value => setState(value as State)}>
        <TabsList>
          {tab('included', t('categories.included'), included)}
          {tab('excluded', t('categories.excluded'), excluded)}
        </TabsList>
        {panel('included', included, t('categories.noProductsInCategory'))}
        {panel('excluded', excluded, t('categories.noExcludedProducts'))}
      </Tabs>
      {adding && (
        <AddProductsDialog
          category={category}
          entityTypeId={rule.entity_type_id}
          onAdded={refresh}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
};
