import {
  PORTAL_FILE_BATCH_SIZE,
  type PortalFilePreview,
  type PortalFileSubmissionResult
} from '@hyllahq/api-types/supplierPortalContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import styles from './Portal.module.css';

export const PortalFileUpload = ({ requestId }: { requestId: string }) => {
  const queryClient = useQueryClient();
  const headerRowId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState('');
  const [headerRow, setHeaderRow] = useState(1);
  const [preview, setPreview] = useState<PortalFilePreview | null>(null);
  const [dirty, setDirty] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [results, setResults] = useState<PortalFileSubmissionResult[]>([]);

  const template = useMutation({
    mutationFn: () => api.supplierPortal.template({ request_id: requestId }),
    onSuccess: ({ filename, content }) => {
      const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    }
  });

  const inspect = useMutation({
    mutationFn: (selected: File) =>
      api.supplierPortal.previewFile({
        request_id: requestId,
        file: selected,
        ...(sheet === '' ? {} : { sheet, header_row: headerRow })
      }),
    onMutate: () => {
      setDirty(true);
      setResults([]);
      setAttempted(false);
    },
    onSuccess: report => {
      setPreview(report);
      setSheet(report.sheet ?? '');
      setHeaderRow(report.header_row ?? 1);
      setDirty(false);
    }
  });

  const send = useMutation({
    mutationFn: async (report: PortalFilePreview) => {
      setAttempted(true);
      const ready = report.rows.filter(row => row.status === 'ready');
      for (let offset = 0; offset < ready.length; offset += PORTAL_FILE_BATCH_SIZE) {
        const batch = ready.slice(offset, offset + PORTAL_FILE_BATCH_SIZE);
        const sent = await api.supplierPortal.submitRows({
          request_id: requestId,
          rows: batch.map(({ row, entity_id, items }) => ({ row, entity_id, items }))
        });
        setResults(previous => [...previous, ...sent]);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['supplierPortal'] })
  });

  const busy = inspect.isPending || send.isPending;
  const report = dirty ? null : preview;
  const ready = report?.rows.filter(row => row.status === 'ready').length ?? 0;
  const failed = report?.rows.filter(row => row.status === 'error').length ?? 0;
  const skipped = report?.rows.filter(row => row.status === 'skipped').length ?? 0;
  const sent = results.filter(row => row.status === 'pending').length;
  const rejected = results.filter(row => row.status === 'error').length;
  const byRow = new Map(results.map(row => [row.row, row]));
  const failure = template.error ?? inspect.error ?? send.error;

  return (
    <section className={styles.record} aria-label={t('suppliers.fileUpload')}>
      <h2 className={styles.recordTitle}>{t('suppliers.fileUpload')}</h2>
      <p className={styles.muted}>{t('suppliers.fileUploadHelp')}</p>
      <div className={styles.fileActions}>
        <Button
          variant="outline"
          tone="neutral"
          disabled={template.isPending || busy}
          onClick={() => template.mutate()}
        >
          {t('suppliers.downloadTemplate')}
        </Button>
        <label className={styles.fileField}>
          {t('suppliers.chooseFile')}
          <input
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={busy}
            onChange={event => {
              setFile(event.target.files?.[0] ?? null);
              setPreview(null);
              setSheet('');
              setHeaderRow(1);
              setResults([]);
              setAttempted(false);
              inspect.reset();
              send.reset();
            }}
          />
        </label>
        {preview?.sheets && (
          <>
            <Field className={styles.fileField}>
              <FieldLabel>{t('suppliers.fileSheet')}</FieldLabel>
              <ChoiceSelect
                disabled={busy}
                label={t('suppliers.fileSheet')}
                value={sheet}
                items={preview.sheets.map(name => ({ value: name, label: name }))}
                onChange={name => {
                  setSheet(name);
                  setDirty(true);
                }}
              />
            </Field>
            <label className={styles.fileField} htmlFor={headerRowId}>
              {t('suppliers.fileHeaderRow')}
              <Input
                id={headerRowId}
                type="number"
                min={1}
                max={1000}
                value={headerRow}
                disabled={busy}
                onChange={event => {
                  setHeaderRow(Number(event.target.value));
                  setDirty(true);
                }}
              />
            </label>
          </>
        )}
        <Button
          disabled={
            !file || busy || !Number.isInteger(headerRow) || headerRow < 1 || headerRow > 1000
          }
          onClick={() => {
            if (file) {
              send.reset();
              inspect.mutate(file);
            }
          }}
        >
          {inspect.isPending ? t('suppliers.checking') : t('suppliers.previewFile')}
        </Button>
      </div>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {report && (
        <>
          {[...new Set(report.file_errors)].map(message => (
            <p role="alert" key={message}>
              {message}
            </p>
          ))}
          {report.file_errors.length === 0 && (
            <>
              <p role="status">{t('suppliers.filePreviewSummary', { ready, failed, skipped })}</p>
              {report.rows.length > 0 && (
                <div className={styles.fileResults}>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('suppliers.fileRow')}</TableHead>
                        <TableHead>{t('suppliers.record')}</TableHead>
                        <TableHead>{t('common.status')}</TableHead>
                        <TableHead>{t('suppliers.fileErrors')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.rows.map(row => {
                        const result = byRow.get(row.row) ?? row;
                        return (
                          <TableRow key={row.row}>
                            <TableCell>{row.row}</TableCell>
                            <TableCell>{row.entity_id}</TableCell>
                            <TableCell>
                              {result.status === 'pending'
                                ? t('suppliers.waiting')
                                : result.status === 'ready'
                                  ? t('suppliers.fileReady')
                                  : result.status === 'skipped'
                                    ? t('suppliers.fileSkipped')
                                    : t('suppliers.fileInvalid')}
                            </TableCell>
                            <TableCell>
                              {result.errors.length > 0 && (
                                <div className={styles.error}>
                                  {result.errors
                                    .map(error =>
                                      [error.column, error.message].filter(Boolean).join(' · ')
                                    )
                                    .join('; ')}
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
              {attempted && (
                <p role="status">
                  {t('suppliers.fileSubmissionSummary', { sent, failed: rejected })}
                </p>
              )}
              <div>
                <Button
                  disabled={busy || attempted || ready === 0}
                  onClick={() => send.mutate(report)}
                >
                  {t('suppliers.sendValidRows')}
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
};
