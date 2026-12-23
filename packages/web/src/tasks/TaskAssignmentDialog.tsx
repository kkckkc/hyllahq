import {
  TASK_MAX_INSTRUCTIONS,
  TASK_MAX_TITLE,
  type TaskAssignee,
  type TaskAssigneeOption,
  type TaskDetail,
  type TaskSelection
} from '@hyllahq/api-types/tasksContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem
} from '@hyllahq/components/Combobox';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Textarea } from '@hyllahq/components/Textarea';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { roleLabel } from '../i18n/labels';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useTaskMutation } from './taskQueries';
import styles from './TasksPage.module.css';

type Target = { selection: TaskSelection } | { id: string };

const SEARCH_DELAY_MS = 250;

const keyOf = ({ kind, id }: TaskAssignee) => `${kind}:${id}`;

const nameOf = (option: TaskAssigneeOption) =>
  option.kind === 'role' && option.name !== null
    ? roleLabel({ id: option.id, label: option.name })
    : (option.name ?? option.id);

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
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [assignee, setAssignee] = useState<TaskAssigneeOption | null>(null);
  const [text, setText] = useState('');
  const [searched, setSearched] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearched(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const candidates = useQuery({
    queryKey: ['task-assignees', workspace, target, searched],
    queryFn: () => api.tasks.assignees({ workspace, ...target, query: searched }),
    placeholderData: keepPreviousData,
    staleTime: 0
  });
  const save = useTaskMutation((workspace, chosen: TaskAssignee) =>
    'selection' in target
      ? api.tasks.create({
          workspace,
          selection: target.selection,
          assignee: chosen,
          title,
          instructions
        })
      : api.tasks.update({ workspace, id: target.id, action: 'reassign', assignee: chosen })
  );
  const items = candidates.isError ? [] : (candidates.data?.items ?? []);
  const nobody = candidates.isSuccess && searched === '' && items.length === 0;
  const ready = assignee !== null && (!creating || title.trim() !== '');
  const total = candidates.data?.total;

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(creating ? 'tasks.assign' : 'tasks.reassign')}</DialogTitle>
          {total !== undefined && !candidates.isError && (
            <DialogDescription>
              {t(creating ? 'tasks.selectedProducts' : 'tasks.productsInTask', { count: total })}
            </DialogDescription>
          )}
        </DialogHeader>
        <form
          onSubmit={event => {
            event.preventDefault();
            if (assignee && ready && !save.isPending) {
              save.mutate({ kind: assignee.kind, id: assignee.id }, { onSuccess: onSave });
            }
          }}
        >
          <DialogBody>
            <div className={styles.form}>
              {creating && (
                <>
                  <Field>
                    <FieldLabel>{t('tasks.title')}</FieldLabel>
                    <Input
                      value={title}
                      maxLength={TASK_MAX_TITLE}
                      required
                      onChange={event => setTitle(event.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel optional>{t('tasks.instructions')}</FieldLabel>
                    <Textarea
                      value={instructions}
                      maxLength={TASK_MAX_INSTRUCTIONS}
                      rows={4}
                      onChange={event => setInstructions(event.target.value)}
                    />
                  </Field>
                </>
              )}
              <Field>
                <FieldLabel>{t('tasks.assignee')}</FieldLabel>
                <Combobox<TaskAssigneeOption>
                  items={items}
                  // The server has searched
                  filter={null}
                  value={assignee}
                  onValueChange={setAssignee}
                  inputValue={text}
                  onInputValueChange={setText}
                  itemToStringLabel={nameOf}
                  isItemEqualToValue={(a, b) => keyOf(a) === keyOf(b)}
                  disabled={nobody || save.isPending}
                >
                  <ComboboxInput placeholder={t('tasks.chooseAssignee')} />
                  <ComboboxContent>
                    {(option: TaskAssigneeOption) => (
                      <ComboboxItem key={keyOf(option)} value={option}>
                        {option.kind === 'role'
                          ? t('tasks.roleAssignee', { name: nameOf(option) })
                          : nameOf(option)}
                      </ComboboxItem>
                    )}
                  </ComboboxContent>
                </Combobox>
                {candidates.data?.has_more && (
                  <FieldDescription>{t('tasks.keepTypingToNarrow')}</FieldDescription>
                )}
              </Field>
              {candidates.isPending && <p role="status">{t('tasks.loadingAssignees')}</p>}
              {nobody && <p>{t('tasks.noAssignees')}</p>}
              {candidates.error && <p role="alert">{errorMessage(candidates.error)}</p>}
              {save.error && <p role="alert">{errorMessage(save.error)}</p>}
            </div>
          </DialogBody>
          <DialogActions>
            <Button
              type="button"
              variant="outline"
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
