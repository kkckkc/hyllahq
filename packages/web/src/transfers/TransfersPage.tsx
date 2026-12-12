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
import { openConflictCountQuery } from '../conflicts/conflictQueries';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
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
  { label: 'All', search: {} },
  { label: 'Running', search: { status: 'running' } },
  { label: 'Failed', search: { status: 'failed' } },
  { label: 'Imports', search: { kind: 'import' } },
  { label: 'Exports', search: { kind: 'export' } }
];

const Progress = ({ run }: { run: TransferRun }) => {
  const ratio = progressRatio(run.progress);
  return (
    <div className={styles.progress}>
      <span className={styles.count}>{describeProgress(run)}</span>
      <progress
        className={styles.bar}
        data-status={run.status}
        aria-label={`Progress of ${run.name}`}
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
  const errors = useQuery({
    ...transferErrorsQuery(workspace, id, failed),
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
    <aside aria-label="Job detail" className={styles.panel}>
      <div>
        <div className={styles.eyebrow}>{data.kind === 'import' ? 'Import' : 'Export'}</div>
        <h2 className={styles.panelTitle}>{data.name}</h2>
        <span className={styles.muted} role="status">
          {statusLabel(data)}
          {data.started_at && ` · started ${relativeTime(data.started_at)}`}
          {data.attempt_count > 1 && ` · attempt ${data.attempt_count}`}
        </span>
      </div>
      <dl className={styles.tiles}>
        <div className={styles.tile}>
          <dt>Processed</dt>
          <dd>{data.progress.done.toLocaleString('en')}</dd>
        </div>
        <div className={styles.tile}>
          <dt>Changed</dt>
          <dd>{data.progress.changed.toLocaleString('en')}</dd>
        </div>
        {data.kind === 'import' && (
          <div className={styles.tile}>
            <dt>Unchanged</dt>
            <dd>{data.progress.unchanged.toLocaleString('en')}</dd>
          </div>
        )}
        <div className={styles.tile}>
          <dt>Failed</dt>
          <dd className={failed > 0 ? styles.warning : undefined}>{failed.toLocaleString('en')}</dd>
        </div>
      </dl>
      <Progress run={data} />
      {(conflicts.data?.open ?? 0) > 0 && (
        <p>
          <Link to="/$workspace/conflicts" params={{ workspace }} search={{ job: id }}>
            {conflicts.data?.open.toLocaleString('en')} changed{' '}
            {conflicts.data?.open === 1 ? 'value was' : 'values were'} set by hand: review
          </Link>
        </p>
      )}
      {data.error && data.status !== 'cancelled' && (
        <p className={styles.error}>Stopped: {data.error}</p>
      )}
      <div className={styles.actions}>
        {data.can_resume && (
          <Button size="sm" disabled={resume.isPending} onClick={() => resume.mutate()}>
            Resume from {resumePoint(data)}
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
            Cancel
          </Button>
        )}
        {data.can_manage && data.kind === 'export' && data.status === 'succeeded' && data.file && (
          <Button size="sm" variant="ghost" tone="neutral" onClick={() => download.mutate('file')}>
            Download {data.file.name}
          </Button>
        )}
        {data.can_manage && failed > 0 && (
          <Button
            size="sm"
            variant="ghost"
            tone="neutral"
            onClick={() => download.mutate('errors')}
          >
            Download error report
          </Button>
        )}
      </div>
      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {!data.can_manage && (
        <p className={styles.muted}>
          The record errors and files are for the user who started the job and workspace
          administrators, with access to all the data the job was started with.
        </p>
      )}
      {data.can_manage && (
        <section className={styles.errors} aria-labelledby="record-errors">
          <h3 id="record-errors" className={styles.sectionTitle}>
            Record errors
          </h3>
          {errors.data?.items.length === 0 && <p className={styles.muted}>No record errors.</p>}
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
            <p className={styles.muted}>Download the error report for all of them.</p>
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
          eyebrow="Data in & out"
          title="Jobs"
          subtitle="Imports and exports run in the background. A job that stops can be resumed where it stopped, and errors are reported per record."
        >
          {canImport && (
            <Button onClick={() => navigate({ to: '/$workspace/import', params: { workspace } })}>
              Import CSV
            </Button>
          )}
          {canView && (
            <Button variant="ghost" tone="neutral" onClick={() => setExporting(true)}>
              Export CSV
            </Button>
          )}
        </PageHeader>

        <fieldset className={styles.tabs} aria-label="Show">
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
                <TableHead>Job</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead>Errors</TableHead>
                <TableHead>Started</TableHead>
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
                      <span className={styles.muted}>
                        {run.kind === 'import' ? 'Import' : 'Export'}
                      </span>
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
                    {run.progress.failed.toLocaleString('en')}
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
            {tab === TABS[0] ? 'No imports or exports yet.' : 'No jobs match.'}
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
