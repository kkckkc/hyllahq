import { Button } from '@hyllahq/components/Button';
import { PlusIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import styles from './ClassificationPanel.module.css';
import {
  AlertIcon,
  ClassificationSection,
  countLabel,
  ErrorBanner,
  IdentifiersIcon
} from './ClassificationSection';
import { entityIdentifiersQuery } from './entityClassificationQueries';
import { checkIdentifier } from './identifierDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Identifier = { system: string; id: string };

/** The identifiers a record has in other systems. An identifier is edited by replacing it. */
export const IdentifiersPanel = ({ entityId, canEdit }: { entityId: string; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const identifiers = useQuery(entityIdentifiersQuery(workspace, entityId));
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Identifier | null>(null);
  const [draft, setDraft] = useState({ system: '', identifier: '' });
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<{
    message: string;
    retry: () => void;
  } | null>(null);

  const list = identifiers.data ?? [];
  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
    setDraft({ system: '', identifier: '' });
    setError(null);
  };
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ['entities', 'identifiers', workspace, entityId]
    });
  const address = (item: Identifier) => ({
    workspace,
    id: entityId,
    system: item.system,
    identifier: item.id
  });

  const save = useMutation({
    mutationFn: async (next: { system: string; identifier: string }) => {
      if (editing?.system === next.system && editing.id === next.identifier) return;
      // Add first, so that a refused new value leaves the old one in place
      await api.externalIdentifiers.add({ workspace, id: entityId, ...next });
      if (editing) await api.externalIdentifiers.remove(address(editing));
    },
    onSuccess: async () => {
      closeForm();
      await refresh();
    },
    onError: failure => setError(errorMessage(failure))
  });
  const remove = useMutation({
    mutationFn: (item: Identifier) => api.externalIdentifiers.remove(address(item)),
    onError: (failure, item) =>
      setFailure({
        message: `Couldn't remove ${item.system} ${item.id}: ${errorMessage(failure)} Nothing was changed.`,
        retry: () => removeWithUndo(item)
      })
  });

  const removeWithUndo = async (item: Identifier) => {
    setFailure(null);
    try {
      await remove.mutateAsync(item);
    } catch {
      return;
    }
    if (editing?.system === item.system && editing.id === item.id) closeForm();
    await refresh();
    toasts.add({
      title: `Removed ${item.system} ${item.id}`,
      actionProps: {
        children: 'Undo',
        onClick: () =>
          api.externalIdentifiers
            .add({
              workspace,
              id: entityId,
              system: item.system,
              identifier: item.id
            })
            .then(refresh, failure =>
              setFailure({
                message: `Couldn't restore ${item.system} ${item.id}: ${errorMessage(failure)}`,
                retry: () => void removeWithUndo(item)
              })
            )
      }
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const checked = checkIdentifier(
      draft,
      list,
      editing
        ? list.find(item => item.system === editing.system && item.id === editing.id)
        : undefined
    );
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    save.mutate(checked);
  };

  const showForm = canEdit && (formOpen || editing !== null);

  return (
    <ClassificationSection
      id="identifiers-heading"
      icon={<IdentifiersIcon />}
      title="Identifiers"
      count={countLabel(list.length, 'identifier', 'identifiers')}
      actions={
        canEdit &&
        !showForm && (
          <Button variant="outline" tone="neutral" size="sm" onClick={() => setFormOpen(true)}>
            <PlusIcon />
            Add identifier
          </Button>
        )
      }
    >
      {identifiers.error && (
        <ErrorBanner
          message={`Couldn't load the identifiers: ${errorMessage(identifiers.error)}`}
          actionLabel="Retry"
          onAction={() => void identifiers.refetch()}
        />
      )}
      {failure && (
        <ErrorBanner
          message={failure.message}
          actionLabel="Try again"
          onAction={() => {
            const { retry } = failure;
            setFailure(null);
            retry();
          }}
        />
      )}
      {list.map(item => (
        <div
          key={`${item.system}/${item.id}`}
          className={styles.identifier}
          data-editing={editing?.system === item.system && editing.id === item.id ? '' : undefined}
        >
          <span className={`${styles.system} ${styles.mono}`}>{item.system}</span>
          <span className={`${styles.identifierValue} ${styles.mono}`}>{item.id}</span>
          {canEdit && (
            <span className={styles.rowActions}>
              <button
                type="button"
                className={styles.textButton}
                data-accent=""
                aria-label={`Edit ${item.system} identifier`}
                onClick={() => {
                  setEditing(item);
                  setFormOpen(true);
                  setDraft({ system: item.system, identifier: item.id });
                  setError(null);
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className={styles.textButton}
                disabled={remove.isPending}
                aria-label={`Remove ${item.system} identifier`}
                onClick={() => void removeWithUndo(item)}
              >
                Remove
              </button>
            </span>
          )}
        </div>
      ))}
      {list.length === 0 && !identifiers.isPending && (
        <p className={styles.empty}>This record has no identifiers in other systems.</p>
      )}
      {showForm && (
        <form className={styles.form} onSubmit={submit}>
          <span className={styles.formTitle}>
            {editing ? 'Edit identifier (replaces the old value)' : 'Add identifier'}
          </span>
          <div className={styles.formRow}>
            <label className={styles.formField} htmlFor="identifier-system">
              System
              <Input
                id="identifier-system"
                className={`${styles.systemInput} ${styles.mono}`}
                placeholder="e.g. erp"
                value={draft.system}
                onChange={event => {
                  setError(null);
                  setDraft(current => ({
                    ...current,
                    system: event.target.value
                  }));
                }}
              />
            </label>
            <label className={styles.formField} htmlFor="identifier-value" data-grow="">
              Identifier
              <Input
                id="identifier-value"
                className={styles.mono}
                placeholder="Identifier in that system"
                value={draft.identifier}
                onChange={event => {
                  setError(null);
                  setDraft(current => ({
                    ...current,
                    identifier: event.target.value
                  }));
                }}
              />
            </label>
            <Button type="submit" disabled={save.isPending}>
              {editing ? 'Save' : 'Add'}
            </Button>
            <Button type="button" variant="outline" tone="neutral" onClick={closeForm}>
              Cancel
            </Button>
          </div>
          {error !== null && (
            <p className={styles.inlineError} role="alert">
              <AlertIcon />
              <span>{error}</span>
            </p>
          )}
        </form>
      )}
    </ClassificationSection>
  );
};
