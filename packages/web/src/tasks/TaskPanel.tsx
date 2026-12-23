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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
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
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { roleLabel } from '../i18n/labels';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { TaskAssignmentDialog } from './TaskAssignmentDialog';
import { taskQuery, useTaskMutation } from './taskQueries';
import styles from './TasksPage.module.css';

export const statusLabel = (status: TaskStatus) => t(`tasks.status.${status}`);

export const progress = (task: TaskSummary) =>
  t('tasks.progress', { done: task.done, total: task.total });

export const assigneeLabel = (task: TaskSummary) => {
  const { kind, id, name } = task.assignee;
  if (name === null) return t('tasks.unavailableAssignee');
  return kind === 'role' ? t('tasks.roleAssignee', { name: roleLabel({ id, label: name }) }) : name;
};

/** One task: who has it, what is asked, and its products to mark done or take up again. */
export const TaskPanel = ({ id }: { id: string }) => {
  const workspace = useWorkspaceId();
  const query = useQuery(taskQuery(workspace, id));
  const [action, setAction] = useState<'reassign' | 'cancel'>();
  const cancel = useTaskMutation((workspace, id: string) =>
    api.tasks.update({ workspace, id, action: 'cancel' })
  );
  const setDone = useTaskMutation((workspace, input: { entityId: string; done: boolean }) =>
    api.tasks.setDone({ workspace, id, ...input })
  );
  if (query.error) return <p role="alert">{errorMessage(query.error)}</p>;
  if (!query.data) return null;
  return (
    <div className={styles.panel}>
      {query.data.can_manage && (
        <div className={styles.manage}>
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
        </div>
      )}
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
        <Dialog open onOpenChange={open => !open && !cancel.isPending && setAction(undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('tasks.cancelTask')}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <p>{t('tasks.cancelDescription')}</p>
              {cancel.error && <p role="alert">{errorMessage(cancel.error)}</p>}
            </DialogBody>
            <DialogActions>
              <DialogCancel disabled={cancel.isPending} onClick={() => setAction(undefined)}>
                {t('tasks.keepTask')}
              </DialogCancel>
              <DialogConfirm
                destructive
                disabled={cancel.isPending}
                onClick={() => cancel.mutate(id, { onSuccess: () => setAction(undefined) })}
              >
                {t('tasks.cancelTask')}
              </DialogConfirm>
            </DialogActions>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
};
