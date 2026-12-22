import type { AuditExportFormat } from '@hyllahq/api-types/auditContract';
import type { HistoryFilter, HistorySource } from '@hyllahq/api-types/historyContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { useMutation } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { saveFile } from '../transfers/transferDraft';
import detailStyles from './EntityDetailPage.module.css';
import styles from './HistoryPanel.module.css';

const SOURCES: { value: HistorySource | undefined; label: () => string }[] = [
  { value: undefined, label: () => t('common.all') },
  { value: 'person', label: () => t('catalog.sourcePeople') },
  { value: 'import', label: () => t('catalog.sourceImports') },
  { value: 'ai', label: () => t('catalog.sourceAi') },
  { value: 'rule', label: () => t('catalog.sourceRules') }
];

const FORMATS: { value: AuditExportFormat; label: string }[] = [
  { value: 'csv', label: 'CSV' }, // i18n-ignore
  { value: 'jsonl', label: 'JSON Lines' } // i18n-ignore
];

/** Narrows the history of a record by source and field, and downloads what is left. */
export const HistoryToolbar = ({
  workspace,
  entityId,
  source,
  onSource,
  field,
  onField,
  filter
}: {
  workspace: string;
  entityId: string;
  source: HistorySource | undefined;
  onSource: (source: HistorySource | undefined) => void;
  /** The field text as typed; `filter` follows once typing pauses */
  field: string;
  onField: (field: string) => void;
  filter: HistoryFilter;
}) => {
  const download = useMutation({
    mutationFn: async (format: AuditExportFormat) => {
      const file = await api.history.export({ workspace, id: entityId, format, ...filter });
      saveFile(file, file.name || `history-${entityId}.${format}`);
    }
  });

  return (
    <div className={styles.toolbar} role="toolbar" aria-label={t('catalog.historyFilters')}>
      <fieldset aria-label={t('catalog.changesFrom')} className={detailStyles.tabs}>
        {SOURCES.map(item => (
          <button
            key={item.value ?? 'all'}
            type="button"
            className={detailStyles.tab}
            aria-pressed={source === item.value}
            onClick={() => onSource(item.value)}
          >
            {item.label()}
          </button>
        ))}
      </fieldset>
      <Input
        className={styles.fieldFilter}
        type="search"
        aria-label={t('catalog.filterByField')}
        placeholder={t('catalog.filterByField')}
        value={field}
        onChange={event => onField(event.target.value)}
      />
      {download.isError && (
        <p role="alert" className={styles.exportError}>
          {errorMessage(download.error)}
        </p>
      )}
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="outline"
              tone="neutral"
              className={styles.exportButton}
              disabled={download.isPending}
            />
          }
        >
          {t('catalog.exportAuditLog')}
        </MenuTrigger>
        <MenuContent align="end">
          {FORMATS.map(item => (
            <MenuItem key={item.value} onClick={() => download.mutate(item.value)}>
              {item.label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    </div>
  );
};
