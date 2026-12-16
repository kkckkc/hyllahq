import {
  AUDIT_DIRECT_EXPORT_LIMIT,
  type AuditExportFormat
} from '@hyllahq/api-types/auditContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { saveFile } from '../transfers/transferDraft';
import { auditExportQuery, auditFilter, type AuditSearch } from './auditQueries';
import styles from './AuditLogPage.module.css';

type Range = 'filters' | 'recent';

const RECENT_DAYS = 90;

/**
 * Downloads the log. A small one comes at once; a large one is written by a job, which this shows
 * and which the inbox links back to.
 */
export const AuditExportPanel = ({
  workspace,
  search,
  runId,
  onStarted
}: {
  workspace: string;
  search: AuditSearch;
  /** The export job shown */
  runId: string | undefined;
  onStarted: (runId: string) => void;
}) => {
  const [format, setFormat] = useState<AuditExportFormat>('csv');
  const [range, setRange] = useState<Range>('filters');
  const run = useQuery({
    ...auditExportQuery(workspace, runId ?? ''),
    enabled: runId !== undefined
  });

  const start = useMutation({
    mutationFn: async () => {
      const filter =
        range === 'filters'
          ? auditFilter(search)
          : { from: new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString() };
      const { total } = await api.audit.list({ workspace, ...filter, limit: 1 });
      if (total > AUDIT_DIRECT_EXPORT_LIMIT) {
        const started = await api.audit.exports.create({ workspace, format, ...filter });
        onStarted(started.id);
        return;
      }
      const file = await api.audit.exportNow({ workspace, format, ...filter });
      saveFile(file, file.name || `audit-log.${format}`);
    }
  });
  const download = useMutation({
    mutationFn: async (id: string) => {
      const file = await api.audit.exports.download({ workspace, id });
      saveFile(file, file.name || 'audit-log');
    }
  });

  const formats: { value: AuditExportFormat; label: string }[] = [
    { value: 'csv', label: 'CSV' },
    { value: 'jsonl', label: 'JSON Lines' }
  ];
  const ranges: { value: Range; label: string }[] = [
    { value: 'filters', label: t('audit.currentFilters') },
    { value: 'recent', label: t('audit.recentEverything', { days: RECENT_DAYS }) }
  ];
  const failure = start.error ?? download.error ?? run.error;
  const data = runId === undefined ? undefined : run.data;

  return (
    <section aria-label={t('audit.export')} className={styles.export}>
      <Select
        items={formats}
        value={format}
        onValueChange={value => setFormat(value as AuditExportFormat)}
      >
        <SelectTrigger aria-label={t('audit.format')} size="sm" />
        <SelectContent>
          {formats.map(item => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select items={ranges} value={range} onValueChange={value => setRange(value as Range)}>
        <SelectTrigger aria-label={t('audit.range')} size="sm" />
        <SelectContent>
          {ranges.map(item => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button size="sm" disabled={start.isPending} onClick={() => start.mutate()}>
        {t('audit.download')}
      </Button>
      <span className={styles.muted}>{t('audit.largeExportsRunAsAJob')}</span>
      {data && (
        <div className={styles.run} role="status">
          {data.status === 'succeeded' && data.file ? (
            <Button
              size="sm"
              variant="ghost"
              tone="neutral"
              onClick={() => download.mutate(data.id)}
            >
              {t('audit.downloadFile', { name: data.file.name })}
            </Button>
          ) : data.status === 'failed' || data.status === 'cancelled' ? (
            <span>{t('audit.exportFailed')}</span>
          ) : (
            <span>{t('audit.exportRunning', { done: data.done, total: data.total ?? 0 })}</span>
          )}
        </div>
      )}
      {failure && <p role="alert">{errorMessage(failure)}</p>}
    </section>
  );
};
