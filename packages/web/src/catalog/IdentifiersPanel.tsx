import { useStructuralEdits } from '../changes/structuralEdits';
import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { PlusIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { IdentifierSystemSelect } from '../entities/IdentifierSystemSelect';
import { api } from '../lib/apiClient';
import styles from './ClassificationPanel.module.css';
import {
  AlertIcon,
  ClassificationSection,
  ErrorBanner,
  IdentifiersIcon
} from './ClassificationSection';
import { entityIdentifiersQuery } from './entityClassificationQueries';
import { checkIdentifier } from './identifierDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Identifier = { system: string; id: string };

/** The identifiers a record has in other systems. An identifier is edited by replacing it. */
export const IdentifiersPanel = ({
  entityId,
  entityTypeCode,
  canEdit
}: {
  entityId: string;
  entityTypeCode: string;
  canEdit: boolean;
}) => {
  const structural = useStructuralEdits();
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const identifiers = useQuery(entityIdentifiersQuery(workspace, entityId));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const entityType = entityTypes.data?.find(type => type.code === entityTypeCode);
  const types = entityType?.identifier_types ?? [];
  const labelOf = (system: string) => types.find(type => type.code === system)?.label ?? system;
  const canEditTypes = useCan('schema.edit');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Identifier | null>(null);
  const [draft, setDraft] = useState({ system: '', identifier: '' });
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<{
    message: string;
    retry: () => void;
  } | null>(null);

  const list = structural?.preview?.identifiers ?? identifiers.data ?? [];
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
      if (structural) {
        await structural.stage({ kind: 'identifier.add', entity_id: entityId, ...next });
        if (editing)
          await structural.stage({
            kind: 'identifier.remove',
            entity_id: entityId,
            system: editing.system,
            identifier: editing.id
          });
        return;
      }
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
    mutationFn: async (item: Identifier) => {
      if (structural)
        await structural.stage({
          kind: 'identifier.remove',
          entity_id: entityId,
          system: item.system,
          identifier: item.id
        });
      else await api.externalIdentifiers.remove(address(item));
    },
    onError: (failure, item) =>
      setFailure({
        message: t('catalog.couldntRemoveNothingWasChanged', {
          system: item.system,
          item: item.id,
          errorMessage: errorMessage(failure)
        }),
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
    if (structural) return;
    toasts.add({
      title: t('catalog.removed2', { system: item.system, item: item.id }),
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
                message: t('catalog.couldntRestore', {
                  system: item.system,
                  item: item.id,
                  errorMessage: errorMessage(failure)
                }),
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
      types,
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
      title={t('catalog.identifiers')}
      count={t('catalog.identifierCount', { count: list.length })}
      actions={
        canEdit &&
        !showForm &&
        types.length > 0 && (
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            onClick={() => {
              setDraft({
                system: types.length === 1 ? types[0]!.code : '',
                identifier: ''
              });
              setFormOpen(true);
            }}
          >
            <PlusIcon />
            {t('catalog.addIdentifier')}
          </Button>
        )
      }
    >
      {identifiers.error && (
        <ErrorBanner
          message={t('catalog.couldntLoadTheIdentifiers', {
            errorMessage: errorMessage(identifiers.error)
          })}
          actionLabel={t('catalog.retry')}
          onAction={() => void identifiers.refetch()}
        />
      )}
      {failure && (
        <ErrorBanner
          message={failure.message}
          actionLabel={t('catalog.tryAgain')}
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
          <span className={`${styles.system} ${styles.mono}`}>{labelOf(item.system)}</span>
          <span className={`${styles.identifierValue} ${styles.mono}`}>{item.id}</span>
          {canEdit && (
            <span className={styles.rowActions}>
              <button
                type="button"
                className={styles.textButton}
                data-accent=""
                aria-label={t('catalog.editIdentifier', { system: labelOf(item.system) })}
                onClick={() => {
                  setEditing(item);
                  setFormOpen(true);
                  setDraft({ system: item.system, identifier: item.id });
                  setError(null);
                }}
              >
                {t('common.edit')}
              </button>
              <button
                type="button"
                className={styles.textButton}
                disabled={remove.isPending}
                aria-label={t('catalog.removeIdentifier', { system: labelOf(item.system) })}
                onClick={() => void removeWithUndo(item)}
              >
                {t('common.remove')}
              </button>
            </span>
          )}
        </div>
      ))}
      {list.length === 0 && !identifiers.isPending && (
        <p className={styles.empty}>{t('catalog.thisRecordHasNoIdentifiers')}</p>
      )}
      {entityType && types.length === 0 && canEdit && (
        <p className={styles.empty}>
          {t('catalog.noIdentifierTypes', { entityType: entityType.label })}{' '}
          {canEditTypes && (
            <Link
              to="/$workspace/entity-types/$entityTypeId"
              params={{ workspace, entityTypeId: entityType.id }}
            >
              {t('catalog.defineIdentifierTypes')}
            </Link>
          )}
        </p>
      )}
      {showForm && (
        <form className={styles.form} onSubmit={submit}>
          <span className={styles.formTitle}>
            {editing ? t('catalog.editIdentifierReplacesTheOld') : t('catalog.addIdentifier')}
          </span>
          <div className={styles.formRow}>
            <div className={styles.formField}>
              <span aria-hidden="true">{t('common.system')}</span>
              <IdentifierSystemSelect
                label={t('common.system')}
                className={styles.systemInput}
                entityTypeId={entityType?.id}
                value={draft.system}
                onChange={system => {
                  setError(null);
                  setDraft(current => ({ ...current, system }));
                }}
              />
            </div>
            <label className={styles.formField} htmlFor="identifier-value" data-grow="">
              {t('common.identifier')}
              <Input
                id="identifier-value"
                className={styles.mono}
                placeholder={t('catalog.identifierInThatSystem')}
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
              {editing ? t('common.save') : t('common.add')}
            </Button>
            <Button type="button" variant="outline" tone="neutral" onClick={closeForm}>
              {t('common.cancel')}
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
