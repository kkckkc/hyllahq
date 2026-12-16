import type { TaskStatus, TaskSummary } from '@hyllahq/api-types/tasksContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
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
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { roleLabel } from '../i18n/labels';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { TaskAssignmentDialog } from './TaskAssignmentDialog';
import {
  TASK_PAGE_SIZE,
  TASK_STATUSES,
  TASK_VIEWS,
  taskQuery,
  tasksQuery,
  type TaskSearch,
  type TaskView,
  useTaskMutation
} from './taskQueries';
import styles from './TasksPage.module.css';

const statusLabel = (status: TaskStatus) => t(`tasks.status.${status}`);

const progress = (task: TaskSummary) => t('tasks.progress', { done: task.done, total: task.total });

const assigneeLabel = (task: TaskSummary) => {
  const { kind, id, name } = task.assignee;
  if (name === null) return t('tasks.unavailableAssignee');
  return kind === 'role' ? t('tasks.roleAssignee', { name: roleLabel({ id, label: name }) }) : name;
};

const TaskDetails = ({ id, search }: { id: string; search: TaskSearch }) => {
  const workspace = useWorkspaceId();
  const query = useQuery(taskQuery(workspace, id));
  const [action, setAction] = useState<'reassign' | 'cancel'>();
  const cancel = useTaskMutation((workspace, id: string) =>
    api.tasks.update({ workspace, id, action: 'cancel' })
  );
  const setDone = useTaskMutation((workspace, input: { entityId: string; done: boolean }) =>
    api.tasks.setDone({ workspace, id, ...input })
  );
  const { task: _task, ...back } = search;
  return (
    <div className={styles.page}>
      <Link to="/$workspace/tasks" params={{ workspace }} search={back}>
        {t('tasks.back')}
      </Link>
      {query.error ? (
        <p role="alert">{errorMessage(query.error)}</p>
      ) : (
        query.data && (
          <>
            <PageHeader
              eyebrow={t('common.inbox')}
              title={query.data.title}
              subtitle={progress(query.data)}
            >
              {query.data.can_manage && (
                <>
                  <Button variant="outline" tone="neutral" onClick={() => setAction('reassign')}>
                    {t('tasks.reassign')}
                  </Button>
                  <Button
                    variant="outline"
                    tone="neutral"
                    onClick={() => {
                      cancel.reset();
                      setAction('cancel');
                    }}
                  >
                    {t('tasks.cancelTask')}
                  </Button>
                </>
              )}
            </PageHeader>
            <div className={styles.metadata}>
              <span>{statusLabel(query.data.status)}</span>
              <span>{t('tasks.assigneeNamed', { name: assigneeLabel(query.data) })}</span>
              {query.data.creator && (
                <span>{t('tasks.createdBy', { name: query.data.creator.name })}</span>
              )}
            </div>
            {query.data.instructions !== '' && (
              <p className={styles.instructions}>{query.data.instructions}</p>
            )}
            {setDone.error && <p role="alert">{errorMessage(setDone.error)}</p>}
            {query.data.products.length > 0 && (
              <Table aria-label={t('tasks.products')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('tasks.product')}</TableHead>
                    <TableHead>{t('tasks.productStatus')}</TableHead>
                    {query.data.can_work && <TableHead>{t('tasks.actions')}</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {query.data.products.map(product => (
                    <TableRow key={product.id}>
                      <TableCell>
                        <Link
                          to="/$workspace/catalog/$entityTypeId/$entityId"
                          params={{
                            workspace,
                            entityTypeId: product.entity_type_id,
                            entityId: product.id
                          }}
                        >
                          {product.title}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {product.done_at === null
                          ? t('tasks.toDo')
                          : product.done_by
                            ? t('tasks.doneBy', { name: product.done_by.name })
                            : t('tasks.done')}
                      </TableCell>
                      {query.data.can_work && (
                        <TableCell>
                          <Button
                            size="sm"
                            variant="outline"
                            tone="neutral"
                            disabled={setDone.isPending}
                            onClick={() =>
                              setDone.mutate({
                                entityId: product.id,
                                done: product.done_at === null
                              })
                            }
                          >
                            {t(product.done_at === null ? 'tasks.markDone' : 'tasks.reopen')}
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {action === 'reassign' && (
              <TaskAssignmentDialog
                target={{ id }}
                onSave={() => setAction(undefined)}
                onClose={() => setAction(undefined)}
              />
            )}
            {action === 'cancel' && (
              <Dialog
                open
                onOpenChange={open => !open && !cancel.isPending && setAction(undefined)}
              >
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{t('tasks.cancelTask')}</DialogTitle>
                  </DialogHeader>
                  <DialogBody>
                    <p>{t('tasks.cancelDescription')}</p>
                    {cancel.error && <p role="alert">{errorMessage(cancel.error)}</p>}
                  </DialogBody>
                  <DialogActions>
                    <Button
                      variant="ghost"
                      tone="neutral"
                      disabled={cancel.isPending}
                      onClick={() => setAction(undefined)}
                    >
                      {t('tasks.keepTask')}
                    </Button>
                    <Button
                      disabled={cancel.isPending}
                      onClick={() => cancel.mutate(id, { onSuccess: () => setAction(undefined) })}
                    >
                      {t('tasks.cancelTask')}
                    </Button>
                  </DialogActions>
                </DialogContent>
              </Dialog>
            )}
          </>
        )
      )}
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
      <PageHeader eyebrow={t('common.inbox')} title={t('tasks.heading')}>
        <div className={styles.filters}>
          <label>
            {t('tasks.viewLabel')}
            <select
              value={view}
              onChange={event => onSearchChange({ view: event.target.value as TaskView, status })}
            >
              {TASK_VIEWS.filter(view => view !== 'all' || canAdminister).map(view => (
                <option key={view} value={view}>
                  {t(`tasks.view.${view}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('tasks.productStatus')}
            <select
              value={status}
              onChange={event => onSearchChange({ view, status: event.target.value as TaskStatus })}
            >
              {TASK_STATUSES.map(status => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </label>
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
