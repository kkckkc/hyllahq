import { format, t } from '../i18n/i18n';
import type { TransferRun } from '@hyllahq/api-types/transfersContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { relativeTime } from '../catalog/relativeTime';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { openConflictCountQuery } from '../conflicts/conflictQueries';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { BulkChanges } from './BulkChanges';
import { ExportDialog } from './ExportDialog';
import {
  describeProgress,
  progressRatio,
  resumePoint,
  saveFile,
  statusLabel
} from './transferDraft';
import {
  type TransfersSearch,
  transferErrorsQuery,
  transferRunQuery,
  transferRunsQuery,
  transfersKey
} from './transferQueries';
import styles from './TransfersPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const TABS: {
  label: string;
  search: Pick<TransfersSearch, 'status' | 'kind'>;
}[] = [
  {
    get label() {
      return t('common.all');
    },
    search: {}
  },
  {
    get label() {
      return t('transfers.running');
    },
    search: { status: 'running' }
  },
  {
    get label() {
      return t('transfers.failed');
    },
    search: { status: 'failed' }
  },
  {
    get label() {
      return t('transfers.imports');
    },
    search: { kind: 'import' }
  },
  {
    get label() {
      return t('transfers.exports');
    },
    search: { kind: 'export' }
  },
  {
    get label() {
      return t('transfers.bulkActions');
    },
    search: { kind: 'bulk' }
  }
];

const KIND_LABELS: Record<TransferRun['kind'], string> = {
  get import() {
    return t('transfers.kindImport');
  },
  get export() {
    return t('transfers.kindExport');
  },
  get bulk() {
    return t('transfers.kindBulk');
  }
};

const kindLabel = (run: TransferRun) =>
  run.decides_run !== null
    ? t('transfers.kindDecision')
    : run.undo_of === null
      ? KIND_LABELS[run.kind]
      : t('transfers.kindUndo');

const Progress = ({ run }: { run: TransferRun }) => {
  const ratio = progressRatio(run.progress);
  return (
    <div className={styles.progress}>
      <span className={styles.count}>{describeProgress(run)}</span>
      <progress
        className={styles.bar}
        data-status={run.status}
        aria-label={t('transfers.progressOf', { run: run.name })}
        {...(ratio === null || run.status === 'queued' ? {} : { value: ratio })}
      />
    </div>
  );
};

const RunPanel = ({ id }: { id: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const run = useQuery(transferRunQuery(workspace, id));
  const failed = run.data?.progress.failed ?? 0;
  // A bulk run also lists what it skipped
  const listed = run.data?.kind === 'bulk' ? failed + run.data.progress.unchanged : failed;
  const errors = useQuery({
    ...transferErrorsQuery(workspace, id, listed),
    enabled: run.data?.can_manage === true
  });
  const conflicts = useQuery({
    ...openConflictCountQuery(workspace, id),
    enabled: run.data?.kind === 'import'
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: transfersKey(workspace) });
  const cancel = useMutation({
    mutationFn: () => api.transfers.runs.cancel({ workspace, id }),
    onSuccess: refresh
  });
  const resume = useMutation({
    mutationFn: () => api.transfers.runs.resume({ workspace, id }),
    onSuccess: refresh
  });
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const navigate = useNavigate();
  const undo = useMutation({
    mutationFn: () => api.bulkActions.undo({ workspace, id }),
    onSuccess: async started => {
      setConfirmingUndo(false);
      await refresh();
      await navigate({
        to: '/$workspace/jobs',
        params: { workspace },
        search: { run: started.id }
      });
    }
  });
  const download = useMutation({
    mutationFn: async (what: 'file' | 'errors') => {
      const file =
        what === 'file'
          ? await api.transfers.runs.download({ workspace, id })
          : await api.transfers.runs.errorReport({ workspace, id });
      saveFile(file, file.name || (what === 'file' ? 'export.csv' : 'errors.csv'));
    }
  });

  if (run.error) return <p role="alert">{errorMessage(run.error)}</p>;
  if (!run.data) return null;
  const data = run.data;
  const failure = cancel.error ?? resume.error ?? download.error ?? errors.error;

  return (
    <aside aria-label={t('transfers.jobDetail')} className={styles.panel}>
      <div>
        <div className={styles.eyebrow}>{kindLabel(data)}</div>
        <h2 className={styles.panelTitle}>{data.name}</h2>
        <span className={styles.muted} role="status">
          {statusLabel(data)}
          {data.started_at &&
            t('transfers.started', { relativeTime: relativeTime(data.started_at) })}
          {data.attempt_count > 1 && t('transfers.attempt', { attempt_count: data.attempt_count })}
        </span>
      </div>
      <dl className={styles.tiles}>
        <div className={styles.tile}>
          <dt>{t('transfers.processed')}</dt>
          <dd>{format().number(data.progress.done)}</dd>
        </div>
        <div className={styles.tile}>
          <dt>
            {data.ai_classification ||
            data.ai_content_generation ||
            data.ai_extraction ||
            data.ai_tagging
              ? t('transfers.withSuggestions')
              : data.decides_run !== null
                ? t('transfers.decided')
                : t('transfers.changed')}
          </dt>
          <dd>{format().number(data.progress.changed)}</dd>
        </div>
        {data.progress.proposed > 0 && (
          <div className={styles.tile}>
            <dt>{t('transfers.proposed')}</dt>
            <dd>{format().number(data.progress.proposed)}</dd>
          </div>
        )}
        {data.kind !== 'export' && (
          <div className={styles.tile}>
            <dt>{data.kind === 'bulk' ? t('common.skipped') : t('transfers.unchanged')}</dt>
            <dd>{format().number(data.progress.unchanged)}</dd>
          </div>
        )}
        <div className={styles.tile}>
          <dt>{t('transfers.failed')}</dt>
          <dd className={failed > 0 ? styles.warning : undefined}>{format().number(failed)}</dd>
        </div>
      </dl>
      <Progress run={data} />
      {(data.progress.proposed > 0 || data.decides_run !== null) && (
        <p>
          <Link
            to="/$workspace/changes"
            params={{ workspace }}
            search={{ view: 'all', run: data.decides_run ?? id }}
          >
            {t('transfers.showProposals')}
          </Link>
        </p>
      )}
      {(conflicts.data?.open ?? 0) > 0 && (
        <p>
          <Link to="/$workspace/conflicts" params={{ workspace }} search={{ job: id }}>
            {t('transfers.changedByHand', { count: conflicts.data?.open ?? 0 })}
          </Link>
        </p>
      )}
      {data.error && data.status !== 'cancelled' && (
        <p className={styles.error}>{t('transfers.stopped', { error: data.error })}</p>
      )}
      <div className={styles.actions}>
        {data.can_resume && (
          <Button size="sm" disabled={resume.isPending} onClick={() => resume.mutate()}>
            {t('transfers.resumeFrom', { resumePoint: resumePoint(data) })}
          </Button>
        )}
        {data.can_cancel && (
          <Button
            size="sm"
            variant="ghost"
            tone="danger"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            {t('common.cancel')}
          </Button>
        )}
        {data.can_manage && data.kind === 'export' && data.status === 'succeeded' && data.file && (
          <Button size="sm" variant="ghost" tone="neutral" onClick={() => download.mutate('file')}>
            {t('transfers.download', { name: data.file.name })}
          </Button>
        )}
        {data.can_undo && (
          <Button size="sm" variant="ghost" tone="danger" onClick={() => setConfirmingUndo(true)}>
            {t('transfers.undoChanges')}
          </Button>
        )}
        {data.can_manage && listed > 0 && (
          <Button
            size="sm"
            variant="ghost"
            tone="neutral"
            onClick={() => download.mutate('errors')}
          >
            {data.kind === 'bulk'
              ? t('transfers.downloadSkippedAndFailed')
              : t('transfers.downloadErrorReport')}
          </Button>
        )}
      </div>
      {data.undo_of !== null && (
        <p>
          <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: data.undo_of }}>
            {t('transfers.showTheActionThisUndoes')}
          </Link>
        </p>
      )}
      {data.undo_run_id !== null && (
        <p>
          <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: data.undo_run_id }}>
            {t('transfers.showTheUndoOfThis')}
          </Link>
        </p>
      )}
      <ConfirmDialog
        open={confirmingUndo}
        title={t('transfers.undo', { data: data.name })}
        description={t('transfers.everyValueItChangedIs')}
        error={undo.error ? errorMessage(undo.error) : undefined}
        pending={undo.isPending}
        confirmLabel={t('transfers.undoChanges')}
        onConfirm={() => undo.mutate()}
        onClose={() => {
          undo.reset();
          setConfirmingUndo(false);
        }}
      />
      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {!data.can_manage && <p className={styles.muted}>{t('transfers.theRecordErrorsAndFiles')}</p>}
      {data.ai_classification && (
        <p>
          <Link
            to="/$workspace/changes"
            params={{ workspace }}
            search={{ view: 'classifications' }}
          >
            {t('transfers.reviewClassifications')}
          </Link>
        </p>
      )}
      {data.ai_extraction && (
        <p>
          <Link to="/$workspace/changes" params={{ workspace }} search={{ view: 'suggestions' }}>
            {t('ai.reviewExtracted')}
          </Link>
        </p>
      )}
      {data.ai_tagging && (
        <p>
          <Link to="/$workspace/changes" params={{ workspace }} search={{ view: 'tags' }}>
            {t('ai.reviewTags')}
          </Link>
        </p>
      )}
      {data.ai_content_generation && (
        <p>
          <Link to="/$workspace/changes" params={{ workspace }} search={{ view: 'suggestions' }}>
            {t('ai.reviewGeneratedContent')}
          </Link>
        </p>
      )}
      {data.can_manage &&
        data.kind === 'bulk' &&
        !data.ai_classification &&
        !data.ai_content_generation &&
        !data.ai_extraction &&
        !data.ai_tagging && <BulkChanges id={id} changed={data.progress.changed} />}
      {data.can_manage && (
        <section className={styles.errors} aria-labelledby="record-errors">
          <h3 id="record-errors" className={styles.sectionTitle}>
            {data.kind === 'bulk' ? t('transfers.skippedAndFailed') : t('transfers.recordErrors')}
          </h3>
          {errors.data?.items.length === 0 && (
            <p className={styles.muted}>
              {data.kind === 'bulk'
                ? t('transfers.nothingWasSkipped')
                : t('transfers.noRecordErrors')}
            </p>
          )}
          <ul className={styles.errorList}>
            {errors.data?.items.map(error => (
              <li key={error.seq} className={styles.recordError}>
                <span className={styles.errorRef}>
                  <span>{error.record_ref}</span>
                  {error.record_key && <span className={styles.mono}>{error.record_key}</span>}
                  {error.field && <span className={styles.mono}>{error.field}</span>}
                </span>
                <span>{error.message}</span>
              </li>
            ))}
          </ul>
          {errors.data?.next != null && (
            <p className={styles.muted}>{t('transfers.downloadTheReportForAll')}</p>
          )}
        </section>
      )}
    </aside>
  );
};

/** The imports and exports of the workspace, their progress and their record errors. */
export const TransfersPage = ({
  search,
  onSearchChange
}: {
  search: TransfersSearch;
  onSearchChange: (search: TransfersSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const runs = useQuery(transferRunsQuery(workspace, search));
  const canImport = useCanSomewhere('data.edit');
  const canView = useCan('workspace.view');
  const [exporting, setExporting] = useState(false);
  const items = runs.data?.items ?? [];
  const selected = search.run ?? items[0]?.id;
  const tab = TABS.find(
    candidate => candidate.search.status === search.status && candidate.search.kind === search.kind
  );

  return (
    <div className={styles.layout}>
      <div className={styles.page}>
        <PageHeader
          eyebrow={t('common.dataInOut')}
          title={t('common.jobs')}
          subtitle={t('transfers.importsExportsAndBulkActions')}
        >
          {canImport && (
            <Button onClick={() => navigate({ to: '/$workspace/import', params: { workspace } })}>
              {t('transfers.importCsv')}
            </Button>
          )}
          {canView && (
            <Button variant="ghost" tone="neutral" onClick={() => setExporting(true)}>
              {t('transfers.exportCsv')}
            </Button>
          )}
        </PageHeader>

        <fieldset className={styles.tabs} aria-label={t('common.show')}>
          {TABS.map(candidate => (
            <button
              key={candidate.label}
              type="button"
              className={styles.tab}
              aria-pressed={candidate === tab}
              onClick={() => onSearchChange(candidate.search)}
            >
              {candidate.label}
            </button>
          ))}
        </fieldset>

        {runs.error && <p role="alert">{errorMessage(runs.error)}</p>}
        {runs.data && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.job')}</TableHead>
                <TableHead>{t('common.status')}</TableHead>
                <TableHead>{t('common.progress')}</TableHead>
                <TableHead>{t('transfers.errors')}</TableHead>
                <TableHead>{t('transfers.started2')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map(run => (
                <TableRow key={run.id} data-selected={run.id === selected || undefined}>
                  <TableCell>
                    <button
                      type="button"
                      className={styles.rowButton}
                      aria-current={run.id === selected || undefined}
                      onClick={() => onSearchChange({ ...search, run: run.id })}
                    >
                      <span>{run.name}</span>
                      <span className={styles.muted}>{kindLabel(run)}</span>
                    </button>
                  </TableCell>
                  <TableCell>
                    <span className={styles.status} data-status={run.status}>
                      {statusLabel(run)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Progress run={run} />
                  </TableCell>
                  <TableCell className={run.progress.failed > 0 ? styles.warning : undefined}>
                    {format().number(run.progress.failed)}
                  </TableCell>
                  <TableCell className={styles.muted}>
                    {relativeTime(run.started_at ?? run.created_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {runs.data && items.length === 0 && (
          <p className={styles.muted}>
            {tab === TABS[0] ? t('transfers.noJobsYet') : t('transfers.noJobsMatch')}
          </p>
        )}
      </div>
      {selected && <RunPanel key={selected} id={selected} />}
      <ExportDialog
        open={exporting}
        onClose={() => setExporting(false)}
        onStarted={run => {
          setExporting(false);
          onSearchChange({ run: run.id });
        }}
      />
    </div>
  );
};
