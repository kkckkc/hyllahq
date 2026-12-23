import type { CategoryTree } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Tab, Tabs, TabsList } from '@hyllahq/components/Tabs';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CategoryTreeDialog } from './CategoryDialog';
import { TaxonomyImportDialog } from './TaxonomyImportDialog';
import styles from './TreeBar.module.css';

/** With more trees than this, a dropdown is easier to scan than a row of tabs */
const MAX_TABS = 6;

/** Switches between the category trees, and creates or imports one. */
export const TreeBar = ({
  trees,
  current
}: {
  trees: CategoryTree[];
  current: CategoryTree | null;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const catalogs = useQuery(catalogsQuery(workspace));
  const canEdit = useCan('schema.edit');
  const [dialog, setDialog] = useState<'create' | 'import' | null>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const currentCode = current?.code;

  useEffect(() => {
    // The tab of a tree opened by a link can be out of sight in a narrow window
    if (!currentCode) return;
    tabs.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [currentCode]);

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
      {current && items.length <= MAX_TABS && (
        <div ref={tabs} className={styles.tabs}>
          <Tabs size="sm" value={current.code} onValueChange={code => open(String(code))}>
            <TabsList aria-label={t('common.categoryTree')}>
              {items.map(item => (
                <Tab key={item.value} value={item.value}>
                  {item.label}
                </Tab>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      {current && items.length > MAX_TABS && (
        <div className={styles.select}>
          <Select value={current.code} items={items} onValueChange={code => code && open(code)}>
            <SelectTrigger aria-label={t('common.categoryTree')} size="sm" />
            <SelectContent>
              {items.map(item => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {canEdit && (
        <div className={styles.actions}>
          <Button variant="outline" tone="neutral" size="sm" onClick={() => setDialog('create')}>
            {t('categories.newTree')}
          </Button>
          <Button variant="ghost" tone="neutral" size="sm" onClick={() => setDialog('import')}>
            {t('categories.import')}
          </Button>
        </div>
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
