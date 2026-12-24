import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CategoryDialog, CategoryTreeDialog } from './CategoryDialog';
import { type CategorySearch, CategorySearchField } from './CategorySearch';
import { categoriesQuery } from './categoryQueries';
import { TaxonomyImportDialog } from './TaxonomyImportDialog';
import { TaxonomyUpdateBanner } from './TaxonomyUpdateBanner';
import styles from './TreeBar.module.css';

/**
 * The bar above the category screen: switches between the category trees in a dropdown, creates
 * or imports one, and shows what waits for a decision.
 */
export const TreeBar = ({
  trees,
  current,
  search
}: {
  trees: CategoryTree[];
  current: CategoryTree | null;
  search: CategorySearch;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const catalogs = useQuery(catalogsQuery(workspace));
  const canEdit = useCan('schema.edit');
  const [dialog, setDialog] = useState<'create' | 'import' | 'category' | null>(null);
  // The same list as the sidebar's, so that it is already read
  const categories = useQuery({
    ...categoriesQuery(workspace, current?.code ?? ''),
    enabled: current !== null && current.source === null
  });

  const open = (treeCode: string) =>
    void navigate({
      to: '/$workspace/category-trees/$treeCode',
      params: { workspace, treeCode }
    });

  const items = trees.map(tree => ({
    value: tree.code,
    label: tree.kind === 'master' ? `${tree.label} (master)` : tree.label
  }));

  return (
    <div className={styles.bar}>
      <div className={styles.row}>
        {current && (
          <div className={styles.search}>
            <CategorySearchField search={search} />
          </div>
        )}
        {current && (
          <Select value={current.code} items={items} onValueChange={code => code && open(code)}>
            <SelectTrigger aria-label={t('common.categoryTree')} label={t('common.categoryTree')} />
            <SelectContent>
              {items.map(item => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {canEdit && (
          <>
            {current && current.source === null && (
              <Button onClick={() => setDialog('category')}>{t('categories.newCategory')}</Button>
            )}
            <Button variant="outline" tone="neutral" onClick={() => setDialog('create')}>
              {t('categories.newTree')}
            </Button>
            <Button variant="outline" tone="neutral" onClick={() => setDialog('import')}>
              {t('categories.import')}
            </Button>
          </>
        )}
      </div>
      {/* Deciding takes the same access as editing the trees */}
      {canEdit && <TaxonomyUpdateBanner trees={trees} />}
      {dialog === 'category' && current && (
        <CategoryDialog
          treeCode={current.code}
          category={null}
          parentId={null}
          categories={categories.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'import' && (
        <TaxonomyImportDialog tree={null} onClose={() => setDialog(null)} onImported={open} />
      )}
      {dialog === 'create' && (
        <CategoryTreeDialog
          tree={null}
          hasMaster={trees.some(tree => tree.kind === 'master')}
          catalogs={catalogs.data ?? []}
          onClose={() => setDialog(null)}
          onCreated={open}
        />
      )}
    </div>
  );
};
