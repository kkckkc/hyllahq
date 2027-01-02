import type { TaskStatus } from '@hyllahq/api-types/tasksContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { t } from '../i18n/i18n';
import { InboxEyebrow } from '../routes/InboxEyebrow';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  TASK_PAGE_SIZE,
  TASK_STATUSES,
  TASK_VIEWS,
  taskQuery,
  tasksQuery,
  type TaskSearch,
  type TaskView
} from './taskQueries';
import styles from './TasksPage.module.css';

import { assigneeLabel, progress, statusLabel, TaskPanel } from './TaskPanel';

const TaskDetails = ({ id, search }: { id: string; search: TaskSearch }) => {
  const workspace = useWorkspaceId();
  const query = useQuery(taskQuery(workspace, id));
  const { task: _task, ...back } = search;
  return (
    <div className={styles.page}>
      <Link to="/$workspace/tasks" params={{ workspace }} search={back}>
        {t('tasks.back')}
      </Link>
      {query.data && (
        <PageHeader
          eyebrow={<InboxEyebrow />}
          title={query.data.title}
          subtitle={progress(query.data)}
        />
      )}
      <TaskPanel id={id} />
    </div>
  );
};

const TaskList = ({
  search,
  onSearchChange
}: {
  search: TaskSearch;
  onSearchChange: (search: TaskSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const canManageMembers = useCan('members.manage');
  const canEditWorkspace = useCan('data.edit');
  const canRead = useCanSomewhere('data.view');
  const canAdminister = canManageMembers && canEditWorkspace;
  const view = search.view === 'all' && !canAdminister ? 'assigned' : (search.view ?? 'assigned');
  const status = search.status ?? 'open';
  const page = search.page ?? 1;
  const query = useQuery({ ...tasksQuery(workspace, view, status, page), enabled: canRead });
  const pageCount = Math.max(1, Math.ceil((query.data?.total ?? 0) / TASK_PAGE_SIZE));
  useEffect(() => {
    if (query.data && page > pageCount) onSearchChange({ view, status, page: pageCount });
  }, [query.data, page, pageCount, view, status, onSearchChange]);

  return (
    <div className={styles.page}>
      <PageHeader eyebrow={<InboxEyebrow />} title={t('tasks.heading')}>
        <div className={styles.filters}>
          <Field>
            <FieldLabel>{t('tasks.viewLabel')}</FieldLabel>
            <ChoiceSelect
              label={t('tasks.viewLabel')}
              value={view}
              items={TASK_VIEWS.filter(view => view !== 'all' || canAdminister).map(view => ({
                value: view,
                label: t(`tasks.view.${view}`)
              }))}
              onChange={view => onSearchChange({ view: view as TaskView, status })}
            />
          </Field>
          <Field>
            <FieldLabel>{t('tasks.productStatus')}</FieldLabel>
            <ChoiceSelect
              label={t('tasks.productStatus')}
              value={status}
              items={TASK_STATUSES.map(status => ({ value: status, label: statusLabel(status) }))}
              onChange={status => onSearchChange({ view, status: status as TaskStatus })}
            />
          </Field>
        </div>
      </PageHeader>
      {query.error ? (
        <p role="alert">{errorMessage(query.error)}</p>
      ) : (
        query.data &&
        (query.data.items.length === 0 ? (
          <p>{t('tasks.noTasks')}</p>
        ) : (
          <Table aria-label={t('tasks.heading')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('tasks.title')}</TableHead>
                <TableHead>{t('tasks.assignee')}</TableHead>
                <TableHead>{t('tasks.progressLabel')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.items.map(task => (
                <TableRow key={task.id}>
                  <TableCell>
                    <Link
                      to="/$workspace/tasks"
                      params={{ workspace }}
                      search={{ view, status, page, task: task.id }}
                    >
                      {task.title}
                    </Link>
                  </TableCell>
                  <TableCell>{assigneeLabel(task)}</TableCell>
                  <TableCell>{progress(task)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ))
      )}
      {query.data && (pageCount > 1 || page > 1) && (
        <div className={styles.filters}>
          <Button
            variant="outline"
            tone="neutral"
            disabled={page < 2}
            onClick={() => onSearchChange({ view, status, page: page - 1 })}
          >
            {t('common.previous')}
          </Button>
          <Button
            variant="outline"
            tone="neutral"
            disabled={page >= pageCount}
            onClick={() => onSearchChange({ view, status, page: page + 1 })}
          >
            {t('common.next')}
          </Button>
        </div>
      )}
    </div>
  );
};

export const TasksPage = (props: {
  search: TaskSearch;
  onSearchChange: (search: TaskSearch) => void;
}) =>
  props.search.task ? (
    <TaskDetails key={props.search.task} id={props.search.task} search={props.search} />
  ) : (
    <TaskList {...props} />
  );
