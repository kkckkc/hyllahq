import type { TransferRun } from '@hyllahq/api-types/transfersContract';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useState } from 'react';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { ExportFile } from './ExportFile';
import { ImportFile } from './ImportFile';
import { ImportSources } from './ImportSources';
import { TransferRuns } from './TransferRuns';
import styles from './TransfersPage.module.css';
import { type ImportExportSearch, type ImportExportTab, shownTab } from './transfersSearch';

/** Everything that moves files in and out: an import, an export, the saved sources and the runs. */
export const ImportExportPage = ({
  search,
  onSearchChange
}: {
  search: ImportExportSearch;
  onSearchChange: (search: ImportExportSearch) => void;
}) => {
  const canImport = useCanSomewhere('data.edit');
  const canExport = useCan('workspace.view');
  // An import that was started or cancelled makes room for another
  const [importKey, setImportKey] = useState(0);
  const followed = (run: TransferRun) => onSearchChange({ tab: 'history', run: run.id });

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.manage')}
        title={t('navigation.importExport')}
        subtitle={t('transfers.importExportSubtitle')}
      />
      <Tabs
        value={shownTab(search.tab, { canImport, canExport })}
        onValueChange={value => onSearchChange({ tab: value as ImportExportTab })}
      >
        <TabsList aria-label={t('navigation.importExport')}>
          {canImport && <Tab value="import">{t('transfers.tabImport')}</Tab>}
          {canExport && <Tab value="export">{t('transfers.tabExport')}</Tab>}
          <Tab value="sources">{t('transfers.tabSources')}</Tab>
          <Tab value="history">{t('transfers.tabHistory')}</Tab>
        </TabsList>
        {canImport && (
          // Stays mounted, so that a look at another tab does not lose the mapping
          <TabsPanel value="import" keepMounted className={styles.tabPanel}>
            <ImportFile
              key={importKey}
              onStarted={run => {
                setImportKey(importKey + 1);
                followed(run);
              }}
              onCancel={() => setImportKey(importKey + 1)}
            />
          </TabsPanel>
        )}
        {canExport && (
          <TabsPanel value="export" className={styles.tabPanel}>
            <ExportFile
              key={JSON.stringify([search.type, search.filter])}
              initial={
                search.type !== undefined && search.filter !== undefined
                  ? { entityTypeId: search.type, filter: search.filter }
                  : undefined
              }
              onStarted={followed}
            />
          </TabsPanel>
        )}
        <TabsPanel value="sources" className={styles.tabPanel}>
          <ImportSources />
        </TabsPanel>
        <TabsPanel value="history" className={styles.tabPanel}>
          <TransferRuns
            files
            search={search}
            onSearchChange={next => onSearchChange({ tab: 'history', ...next })}
          />
        </TabsPanel>
      </Tabs>
    </div>
  );
};
