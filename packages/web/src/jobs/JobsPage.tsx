import { format, t } from '../i18n/i18n';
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

const timestamp = (iso: string | null) => (iso === null ? '–' : format().dateTime(iso));
const json = (value: unknown) => JSON.stringify(value, null, 2);

const RunDetails = ({ run }: { run: JobRun }) => (
  <div className={styles.details}>
    {run.error && (
      <div>
        <strong>{t('jobs.error')}</strong>
        <pre className={`${styles.json} ${styles.failed}`}>{run.error}</pre>
      </div>
    )}
    {run.result && (
      <div>
        <strong>{t('common.result')}</strong>
        <pre className={styles.json}>{json(run.result)}</pre>
      </div>
    )}
    <div>
      <strong>{t('jobs.payload')}</strong>
      <pre className={styles.json}>{json(run.payload)}</pre>
    </div>
    <span className={styles.mono}>
      {t('jobs.priority', { run: run.id, priority: run.priority })}
      {run.worker_id !== null && t('jobs.worker', { worker_id: run.worker_id })}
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
        <PageHeader eyebrow={t('common.settings')} title={t('jobs.systemJobs')} />
        <p className={styles.muted}>{t('jobs.onlyAdministratorsCanSeeJobs')}</p>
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
        eyebrow={t('common.settings')}
        title={t('jobs.systemJobs')}
        subtitle={t('jobs.jobServersRecurringSchedulesAnd')}
      />
      {failure && <p role="alert">{errorMessage(failure)}</p>}

      <section className={styles.section}>
        <h2 className={styles.heading}>{t('jobs.jobServers')}</h2>
        {servers.data?.length === 0 && (
          <p className={styles.muted}>{t('jobs.noJobServerHasReported')}</p>
        )}
        {servers.data && servers.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('jobs.server')}</TableHead>
                <TableHead>{t('common.status')}</TableHead>
                <TableHead>{t('jobs.lastSeen')}</TableHead>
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
                      {server.status === 'available' ? t('jobs.available') : t('jobs.unavailable')}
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
        <h2 className={styles.heading}>{t('jobs.schedules')}</h2>
        {schedules.data?.length === 0 && (
          <p className={styles.muted}>{t('jobs.thereAreNoSchedules')}</p>
        )}
        {schedules.data && schedules.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.name')}</TableHead>
                <TableHead>{t('common.type')}</TableHead>
                <TableHead>{t('jobs.runs')}</TableHead>
                <TableHead>{t('jobs.priority2')}</TableHead>
                <TableHead>{t('jobs.nextRun')}</TableHead>
                <TableHead>{t('jobs.enabled')}</TableHead>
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
                      aria-label={t('jobs.enabled2', { schedule: schedule.name })}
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
                        {t('jobs.runNow')}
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
        <h2 className={styles.heading}>{t('jobs.runs')}</h2>
        <div className={styles.filters}>
          <Select
            items={[
              { value: ALL, label: t('jobs.anyStatus') },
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
            <SelectTrigger aria-label={t('common.status')} size="sm" />
            <SelectContent>
              <SelectItem value={ALL}>{t('jobs.anyStatus')}</SelectItem>
              {jobRunStatuses.map(status => (
                <SelectItem key={status} value={status}>
                  {status}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            items={[
              { value: ALL, label: t('jobs.anyType') },
              ...types.map(type => ({ value: type, label: type }))
            ]}
            value={search.type ?? ALL}
            onValueChange={value => setFilter({ type: value === ALL ? undefined : String(value) })}
          >
            <SelectTrigger aria-label={t('common.type')} size="sm" />
            <SelectContent>
              <SelectItem value={ALL}>{t('jobs.anyType')}</SelectItem>
              {types.map(type => (
                <SelectItem key={type} value={type}>
                  {type}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {filtered && (
            <Button variant="ghost" tone="neutral" size="sm" onClick={() => onSearchChange({})}>
              {t('common.clearFilters')}
            </Button>
          )}
        </div>
        {runs.data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.type')}</TableHead>
                  <TableHead>{t('common.status')}</TableHead>
                  <TableHead>{t('jobs.planned')}</TableHead>
                  <TableHead>{t('jobs.attempts')}</TableHead>
                  <TableHead>{t('common.progress')}</TableHead>
                  <TableHead>{t('jobs.duration')}</TableHead>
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
                            {expanded === run.id ? t('common.hide') : t('common.details')}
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
                              {t('common.cancel')}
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
              <p className={styles.muted}>
                {filtered ? t('jobs.noRunsMatch') : t('jobs.nothingHasRunYet')}
              </p>
            )}
            <div className={styles.pager}>
              <span className={styles.muted}>{t('common.of', { first, last, total })}</span>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                disabled={page <= 1}
                onClick={() => goTo(page - 1)}
              >
                {t('common.previous')}
              </Button>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                disabled={last >= total}
                onClick={() => goTo(page + 1)}
              >
                {t('common.next')}
              </Button>
            </div>
          </>
        )}
      </section>

      <ConfirmDialog
        open={cancelling !== null}
        title={t('jobs.cancelRun')}
        description={
          cancelling?.status === 'running'
            ? t('jobs.stopTheRunningRunWork', { job_type: cancelling.job_type })
            : t('jobs.cancelQueuedRun', { job_type: cancelling?.job_type ?? '' })
        }
        error={cancel.error ? errorMessage(cancel.error) : undefined}
        pending={cancel.isPending}
        confirmLabel={t('jobs.cancelRun')}
        onConfirm={() => cancelling && cancel.mutate(cancelling.id)}
        onClose={() => setCancelling(null)}
      />
    </div>
  );
};
