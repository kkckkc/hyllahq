import type { AiFileResult } from '@hyllahq/api-types/aiContract';
import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { rich } from '../i18n/rich';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { useExtract, useExtractMany } from './aiQueries';

const statusText = (file: AiFileResult) => {
  if (file.status === 'read') return t('ai.fileRead');
  if (file.status === 'no_text') return t('ai.fileNoText');
  if (file.status === 'pdf_failed') return t('ai.filePdfFailed');
  if (file.status === 'too_large') return t('ai.fileTooLarge');
  if (file.status === 'unsupported') return t('ai.fileUnsupported');
  return t('ai.fileFailed');
};

/**
 * Asks AI to read attribute values from the files of one record, or of every selected record in a
 * job. What it finds is kept for review.
 */
export const ExtractDialog = ({
  target,
  label,
  initialLocale,
  onClose
}: {
  target: { entityId: string } | { selection: BulkSelection };
  /** The record or the selection, as the user reads it */
  label: string;
  initialLocale?: string | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const locales = (useQuery(localesQuery(workspace)).data ?? []).filter(locale => locale.enabled);
  const [chosen, setChosen] = useState(initialLocale ?? '');
  const [missingOnly, setMissingOnly] = useState(true);
  const [instructions, setInstructions] = useState('');
  const one = useExtract();
  const many = useExtractMany();
  const pending = one.isPending || many.isPending;
  const error = one.error ?? many.error;
  const locale =
    locales.find(candidate => candidate.code === chosen) ??
    locales.find(candidate => candidate.fallback_code === null) ??
    locales[0];

  const start = () => {
    const options = {
      ...(locale ? { locale: locale.code } : {}),
      missing_only: missingOnly,
      instructions: instructions.trim() === '' ? null : instructions.trim()
    };
    if ('entityId' in target) one.mutate({ id: target.entityId, ...options });
    else many.mutate({ selection: target.selection, ...options });
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('ai.extractFromFiles')}</DialogTitle>
          <DialogDescription>{label}</DialogDescription>
        </DialogHeader>
        {one.data || many.data ? (
          <>
            <DialogBody>
              {one.data && (
                <div role="status" className={styles.popover}>
                  <p>
                    {one.data.files.length === 0
                      ? t('ai.noFilesRead')
                      : t('ai.extracted', { count: one.data.items.length })}
                  </p>
                  {one.data.files.length > 0 && (
                    <ul>
                      {one.data.files.map(file => (
                        <li key={file.asset_id}>
                          {file.name}
                          <span className={styles.muted}> · {statusText(file)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {many.data && (
                <p role="status">
                  {rich(t('ai.classifyRunsInBackground'), {
                    name: <strong>{many.data.name}</strong>
                  })}
                </p>
              )}
            </DialogBody>
            <DialogActions>
              {many.data ? (
                <>
                  <DialogCancel onClick={onClose}>{t('common.close')}</DialogCancel>
                  <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: many.data.id }}>
                    <DialogConfirm>{t('catalog.openInJobs')}</DialogConfirm>
                  </Link>
                </>
              ) : (
                <DialogConfirm onClick={onClose}>{t('common.close')}</DialogConfirm>
              )}
            </DialogActions>
          </>
        ) : (
          <>
            <DialogBody>
              <div className={styles.popover}>
                <p className={styles.muted}>{t('ai.extractHint')}</p>
                <Field>
                  <FieldLabel>{t('ai.extractLocale')}</FieldLabel>
                  <select
                    className={styles.select}
                    aria-label={t('ai.extractLocale')}
                    value={locale?.code ?? ''}
                    onChange={event => setChosen(event.target.value)}
                  >
                    {locales.map(item => (
                      <option key={item.code} value={item.code}>
                        {item.code}
                      </option>
                    ))}
                  </select>
                </Field>
                <Checkbox checked={missingOnly} onCheckedChange={setMissingOnly}>
                  {t('ai.onlyWithoutValue')}
                </Checkbox>
                <textarea
                  className={styles.textarea}
                  aria-label={t('ai.instructions')}
                  placeholder={t('ai.instructions')}
                  maxLength={2000}
                  value={instructions}
                  onChange={event => setInstructions(event.target.value)}
                />
                {error && (
                  <p role="alert">
                    {t('ai.couldNotExtract')}: {errorMessage(error)}
                  </p>
                )}
              </div>
            </DialogBody>
            <DialogActions>
              <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
              <DialogConfirm disabled={pending} onClick={start}>
                {pending ? t('ai.extracting') : t('ai.start')}
              </DialogConfirm>
            </DialogActions>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
