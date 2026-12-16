import {
  TASK_MAX_INSTRUCTIONS,
  TASK_MAX_TITLE,
  type TaskAssignee,
  type TaskDetail,
  type TaskSelection
} from '@hyllahq/api-types/tasksContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { roleLabel } from '../i18n/labels';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useTaskMutation } from './taskQueries';
import styles from './TasksPage.module.css';

type Target = { selection: TaskSelection } | { id: string };

export const TaskAssignmentDialog = ({
  target,
  onSave,
  onClose
}: {
  target: Target;
  onSave: (task: TaskDetail) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const creating = 'selection' in target;
  const titleId = useId();
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [selected, setSelected] = useState('');
  const candidates = useQuery({
    queryKey: ['task-assignees', workspace, target],
    queryFn: () => api.tasks.assignees({ workspace, ...target }),
    staleTime: 0
  });
  const save = useTaskMutation((workspace, assignee: TaskAssignee) =>
    'selection' in target
      ? api.tasks.create({ workspace, selection: target.selection, assignee, title, instructions })
      : api.tasks.update({ workspace, id: target.id, action: 'reassign', assignee })
  );
  const items = candidates.isError ? [] : (candidates.data?.items ?? []);
  const keyOf = ({ kind, id }: TaskAssignee) => `${kind}:${id}`;
  const assignee = items.find(option => keyOf(option) === selected);
  const ready = assignee !== undefined && (!creating || title.trim() !== '');

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(creating ? 'tasks.assign' : 'tasks.reassign')}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={event => {
            event.preventDefault();
            if (ready && !save.isPending) {
              save.mutate({ kind: assignee.kind, id: assignee.id }, { onSuccess: onSave });
            }
          }}
        >
          <DialogBody>
            <div className={styles.form}>
              {candidates.data && !candidates.error && (
                <p>{t('tasks.selectionSize', { total: candidates.data.total })}</p>
              )}
              {creating && (
                <>
                  <label htmlFor={titleId}>
                    {t('tasks.title')}
                    <Input
                      id={titleId}
                      value={title}
                      maxLength={TASK_MAX_TITLE}
                      required
                      onChange={event => setTitle(event.target.value)}
                    />
                  </label>
                  <label>
                    {t('tasks.instructions')}
                    <textarea
                      value={instructions}
                      maxLength={TASK_MAX_INSTRUCTIONS}
                      rows={3}
                      onChange={event => setInstructions(event.target.value)}
                    />
                  </label>
                </>
              )}
              <label>
                {t('tasks.assignee')}
                <select
                  value={selected}
                  onChange={event => setSelected(event.target.value)}
                  disabled={items.length === 0 || save.isPending}
                >
                  <option value="">{t('tasks.chooseAssignee')}</option>
                  {(['user', 'role'] as const).map(kind => {
                    const options = items.filter(option => option.kind === kind);
                    if (options.length === 0) return null;
                    return (
                      <optgroup
                        key={kind}
                        label={t(kind === 'user' ? 'tasks.people' : 'tasks.roles')}
                      >
                        {options.map(option => (
                          <option key={keyOf(option)} value={keyOf(option)}>
                            {kind === 'role' && option.name !== null
                              ? roleLabel({ id: option.id, label: option.name })
                              : option.name}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </label>
              {candidates.isPending && <p role="status">{t('tasks.loadingAssignees')}</p>}
              {candidates.isSuccess && items.length === 0 && <p>{t('tasks.noAssignees')}</p>}
              {candidates.error && <p role="alert">{errorMessage(candidates.error)}</p>}
              {save.error && <p role="alert">{errorMessage(save.error)}</p>}
            </div>
          </DialogBody>
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              onClick={onClose}
              disabled={save.isPending}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {t(creating ? 'tasks.assign' : 'tasks.reassign')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
};
