import type { JobRun } from '@hyllahq/api-types/jobsContract';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { relativeTime } from '../catalog/relativeTime';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { PageHeader } from '../routes/PageHeader';
import { describeRecurrence, runDuration, runProgress } from './jobFormat';
import {
  JOB_RUN_PAGE_SIZE,
  type JobsSearch,
  jobRunStatuses,
  jobRunsQuery,
  jobSchedulesQuery,
  jobServersQuery,
  jobsKey
} from './jobQueries';
import styles from './JobsPage.module.css';

const ALL = 'all';

const timestamp = (iso: string | null) => (iso === null ? '–' : iso.slice(0, 19).replace('T', ' '));
const json = (value: unknown) => JSON.stringify(value, null, 2);

const RunDetails = ({ run }: { run: JobRun }) => (
  <div className={styles.details}>
    {run.error && (
      <div>
        <strong>Error</strong>
        <pre className={`${styles.json} ${styles.failed}`}>{run.error}</pre>
      </div>
    )}
    {run.result && (
      <div>
        <strong>Result</strong>
        <pre className={styles.json}>{json(run.result)}</pre>
      </div>
    )}
    <div>
      <strong>Payload</strong>
      <pre className={styles.json}>{json(run.payload)}</pre>
    </div>
    <span className={styles.mono}>
      {run.id} · priority {run.priority}
      {run.worker_id !== null && ` · worker ${run.worker_id}`}
    </span>
  </div>
);

/** Job servers, schedules and run history for platform administrators. */
export const JobsPage = ({
  search,
  onSearchChange
}: {
  search: JobsSearch;
  onSearchChange: (search: JobsSearch) => void;
}) => {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const isAdmin = user?.is_admin === true;
  const servers = useQuery({ ...jobServersQuery, enabled: isAdmin });
  const schedules = useQuery({ ...jobSchedulesQuery, enabled: isAdmin });
  const runs = useQuery({ ...jobRunsQuery(search), enabled: isAdmin });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<JobRun | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: jobsKey });
  const setEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.jobs.schedules.update({ id, enabled }),
    onSuccess: refresh
  });
  const runNow = useMutation({
    mutationFn: (id: string) => api.jobs.schedules.run({ id }),
    onSuccess: refresh
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.jobs.runs.cancel({ id }),
    onSuccess: () => setCancelling(null),
    // A run that was picked up meanwhile is refused; show the current state either way
    onSettled: refresh
  });

  if (!isAdmin) {
    return (
      <div className={styles.page}>
        <PageHeader eyebrow="Settings" title="Jobs" />
        <p className={styles.muted}>Only administrators can see jobs.</p>
      </div>
    );
  }

  const page = search.page ?? 1;
  const total = runs.data?.total ?? 0;
  const first = total === 0 ? 0 : (page - 1) * JOB_RUN_PAGE_SIZE + 1;
  const last = Math.min(page * JOB_RUN_PAGE_SIZE, total);
  const goTo = (next: number) => onSearchChange({ ...search, page: next <= 1 ? undefined : next });
  const setFilter = (changes: Partial<JobsSearch>) =>
    onSearchChange({ ...search, ...changes, page: undefined });
  const filtered = search.status !== undefined || search.type !== undefined;

  const types = [
    ...new Set([
      ...(schedules.data?.map(schedule => schedule.job_type) ?? []),
      ...(search.type === undefined ? [] : [search.type])
    ])
  ].sort();
  const failure =
    servers.error ?? schedules.error ?? runs.error ?? setEnabled.error ?? runNow.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Jobs"
        subtitle="Job servers, recurring schedules and the history of runs. Refreshes every few seconds."
      />
      {failure && <p role="alert">{errorMessage(failure)}</p>}

      <section className={styles.section}>
        <h2 className={styles.heading}>Job servers</h2>
        {servers.data?.length === 0 && (
          <p className={styles.muted}>No job server has reported in.</p>
        )}
        {servers.data && servers.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Server</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last seen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers.data.map(server => (
                <TableRow key={server.id}>
                  <TableCell>{server.name}</TableCell>
                  <TableCell>
                    <span
                      className={
                        server.status === 'available' ? styles.available : styles.unavailable
                      }
                    >
                      {server.status === 'available' ? 'Available' : 'Unavailable'}
                    </span>
                  </TableCell>
                  <TableCell>{relativeTime(server.last_seen_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Schedules</h2>
        {schedules.data?.length === 0 && <p className={styles.muted}>There are no schedules.</p>}
        {schedules.data && schedules.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Runs</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Next run</TableHead>
                <TableHead>Enabled</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {schedules.data.map(schedule => (
                <TableRow key={schedule.id}>
                  <TableCell>{schedule.name}</TableCell>
                  <TableCell className={styles.mono}>{schedule.job_type}</TableCell>
                  <TableCell>{describeRecurrence(schedule.recurrence)}</TableCell>
                  <TableCell>{schedule.priority}</TableCell>
                  <TableCell className={styles.mono}>
                    {schedule.enabled ? timestamp(schedule.next_occurrence_at) : '–'}
                  </TableCell>
                  <TableCell>
                    <Switch
                      aria-label={`${schedule.name} enabled`}
                      checked={schedule.enabled}
                      disabled={setEnabled.isPending}
                      onCheckedChange={enabled => setEnabled.mutate({ id: schedule.id, enabled })}
                    />
                  </TableCell>
                  <TableCell>
                    <div className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        disabled={runNow.isPending}
                        onClick={() => runNow.mutate(schedule.id)}
                      >
                        Run now
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className={styles.section}>
        <h2 className={styles.heading}>Runs</h2>
        <div className={styles.filters}>
          <Select
            items={[
              { value: ALL, label: 'Any status' },
              ...jobRunStatuses.map(status => ({
                value: status,
                label: status
              }))
            ]}
            value={search.status ?? ALL}
            onValueChange={value =>
              setFilter({
                status: value === ALL ? undefined : (value as JobRun['status'])
              })
            }
          >
            <SelectTrigger aria-label="Status" size="sm" />
            <SelectContent>
              <SelectItem value={ALL}>Any status</SelectItem>
              {jobRunStatuses.map(status => (
                <SelectItem key={status} value={status}>
                  {status}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            items={[
              { value: ALL, label: 'Any type' },
              ...types.map(type => ({ value: type, label: type }))
            ]}
            value={search.type ?? ALL}
            onValueChange={value => setFilter({ type: value === ALL ? undefined : String(value) })}
          >
            <SelectTrigger aria-label="Type" size="sm" />
            <SelectContent>
              <SelectItem value={ALL}>Any type</SelectItem>
              {types.map(type => (
                <SelectItem key={type} value={type}>
                  {type}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {filtered && (
            <Button variant="ghost" tone="neutral" size="sm" onClick={() => onSearchChange({})}>
              Clear filters
            </Button>
          )}
        </div>
        {runs.data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Planned</TableHead>
                  <TableHead>Attempts</TableHead>
                  <TableHead>Progress</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.data.items.map(run => (
                  <Fragment key={run.id}>
                    <TableRow>
                      <TableCell className={styles.mono}>{run.job_type}</TableCell>
                      <TableCell>
                        <span className={run.status === 'failed' ? styles.failed : undefined}>
                          {run.status}
                        </span>
                      </TableCell>
                      <TableCell className={styles.mono}>{timestamp(run.planned_at)}</TableCell>
                      <TableCell>
                        {run.attempt_count}/{run.max_attempts}
                      </TableCell>
                      <TableCell>{runProgress(run.progress) ?? '–'}</TableCell>
                      <TableCell>{runDuration(run.started_at, run.completed_at) ?? '–'}</TableCell>
                      <TableCell>
                        <div className={styles.actions}>
                          <Button
                            variant="ghost"
                            tone="neutral"
                            size="sm"
                            aria-expanded={expanded === run.id}
                            onClick={() => setExpanded(expanded === run.id ? null : run.id)}
                          >
                            {expanded === run.id ? 'Hide' : 'Details'}
                          </Button>
                          {(run.status === 'queued' ||
                            (run.status === 'running' && !run.cancel_requested)) && (
                            <Button
                              variant="ghost"
                              tone="danger"
                              size="sm"
                              onClick={() => {
                                cancel.reset();
                                setCancelling(run);
                              }}
                            >
                              Cancel
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    {expanded === run.id && (
                      <TableRow>
                        <TableCell colSpan={7}>
                          <RunDetails run={run} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            {total === 0 && (
              <p className={styles.muted}>{filtered ? 'No runs match.' : 'Nothing has run yet.'}</p>
            )}
            <div className={styles.pager}>
              <span className={styles.muted}>
                {first}-{last} of {total}
              </span>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                disabled={page <= 1}
                onClick={() => goTo(page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                disabled={last >= total}
                onClick={() => goTo(page + 1)}
              >
                Next
              </Button>
            </div>
          </>
        )}
      </section>

      <ConfirmDialog
        open={cancelling !== null}
        title="Cancel run"
        description={
          cancelling?.status === 'running'
            ? `Stop the running ${cancelling.job_type} run? Work it has saved is kept, and it can be resumed.`
            : `Cancel the queued ${cancelling?.job_type ?? ''} run?`
        }
        error={cancel.error ? errorMessage(cancel.error) : undefined}
        pending={cancel.isPending}
        confirmLabel="Cancel run"
        onConfirm={() => cancelling && cancel.mutate(cancelling.id)}
        onClose={() => setCancelling(null)}
      />
    </div>
  );
};
