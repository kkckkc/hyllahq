import { Button } from '@hyllahq/components/Button';
import { ChevronDownIcon, CloseIcon, PlusIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { api } from '../lib/apiClient';
import styles from './ClassificationPanel.module.css';
import {
  CatalogsIcon,
  ClassificationSection,
  countLabel,
  ErrorBanner
} from './ClassificationSection';
import { entityCatalogsQuery } from './entityClassificationQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/**
 * The catalogs a record is in, as chips, with a picker for more. A variant shows the catalogs of
 * its root and cannot be changed on its own.
 */
export const CatalogsPanel = ({
  entityId,
  canEdit,
  inherited
}: {
  entityId: string;
  canEdit: boolean;
  /** The record is a variant, so its catalogs come from the root. */
  inherited: boolean;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const [failure, setFailure] = useState<{
    message: string;
    retry: () => void;
  } | null>(null);
  const assigned = useQuery(entityCatalogsQuery(workspace, entityId));
  const catalogs = useQuery(catalogsQuery(workspace));
  const editable = canEdit && !inherited;

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['entities', 'catalogs', workspace, entityId]
      }),
      queryClient.invalidateQueries({
        queryKey: ['entities', 'search', workspace]
      }),
      queryClient.invalidateQueries({ queryKey: ['catalogs', workspace] })
    ]);

  const add = useMutation({
    mutationFn: (code: string) =>
      api.assortment.add({ workspace, id: entityId, catalog_code: code }),
    onSuccess: () => {
      setFailure(null);
      return refresh();
    },
    onError: (error, code) =>
      setFailure({
        message: `Couldn't add: ${errorMessage(error)}`,
        retry: () => add.mutate(code)
      })
  });
  const remove = useMutation({
    mutationFn: (code: string) => api.assortment.remove({ workspace, id: entityId, catalog: code })
  });

  const removeWithUndo = async (code: string, label: string) => {
    setFailure(null);
    try {
      await remove.mutateAsync(code);
    } catch (error) {
      setFailure({
        message: `Couldn't save: removing ${label} failed (${errorMessage(error)}). Nothing was changed.`,
        retry: () => void removeWithUndo(code, label)
      });
      return;
    }
    await refresh();
    toasts.add({
      title: `Removed from ${label}`,
      actionProps: { children: 'Undo', onClick: () => add.mutate(code) }
    });
  };

  const current = assigned.data ?? [];
  const options = (catalogs.data ?? []).filter(
    catalog => !current.some(candidate => candidate.code === catalog.code)
  );
  const loadFailure = assigned.error ?? catalogs.error;

  return (
    <ClassificationSection
      id="catalogs-heading"
      icon={<CatalogsIcon />}
      title="Catalogs"
      count={countLabel(current.length, 'catalog', 'catalogs')}
      actions={
        editable && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="outline"
                  tone="neutral"
                  size="sm"
                  disabled={options.length === 0 || add.isPending}
                />
              }
            >
              <PlusIcon />
              Add to catalog
              <ChevronDownIcon />
            </MenuTrigger>
            <MenuContent align="end">
              {options.map(option => (
                <MenuItem
                  key={option.code}
                  onClick={() => {
                    setFailure(null);
                    add.mutate(option.code);
                  }}
                >
                  {option.label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )
      }
    >
      {loadFailure && (
        <ErrorBanner
          message={`Couldn't load the catalogs: ${errorMessage(loadFailure)}`}
          actionLabel="Retry"
          onAction={() => {
            void assigned.refetch();
            void catalogs.refetch();
          }}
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
      {inherited && current.length > 0 && (
        <p className={styles.empty}>This variant is in the catalogs of its root record.</p>
      )}
      <div className={styles.chips}>
        {current.map(catalog => (
          <span key={catalog.code} className={styles.chip} data-editable={editable || undefined}>
            <span className={styles.chipText}>
              <span className={styles.chipLeaf}>{catalog.label}</span>
            </span>
            {editable && (
              <button
                type="button"
                className={styles.iconButton}
                title="Remove"
                aria-label={`Remove from ${catalog.label}`}
                onClick={() => void removeWithUndo(catalog.code, catalog.label)}
              >
                <CloseIcon />
              </button>
            )}
          </span>
        ))}
      </div>
      {current.length === 0 && !assigned.isPending && (
        <p className={styles.empty}>
          {inherited
            ? 'Its root record is not in any catalog.'
            : 'This record is not in any catalog.'}
        </p>
      )}
    </ClassificationSection>
  );
};
