import type {
  PublicationVersion,
  WorkspaceSubscription
} from '@hyllahq/api-types/workspacePublicationsContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { ModelReport } from '../modelTransfer/ModelReport';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ConfirmDialog } from './ConfirmDialog';
import { MappingDialog } from './MappingDialog';
import { publicationStatusLabel, versionToApply } from './publicationFormat';
import { publicationsKey, publicationVersionsQuery } from './publicationQueries';
import { RecordTitles } from './RecordTitles';
import { StructureChanges } from './StructureChanges';
import styles from './SharedWorkspaces.module.css';
import { VersionTable } from './VersionTable';

type DialogProps = { subscription: WorkspaceSubscription; onClose: () => void };

const AcceptDialog = ({ subscription: { id, source_workspace }, onClose }: DialogProps) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const [auto, setAuto] = useState(false);
  const accept = useMutation({
    mutationFn: () => api.subscriptions.accept({ workspace, id, auto_apply: auto }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: publicationsKey(workspace) });
      onClose();
    }
  });
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('workspacePublications.acceptTitle', { workspace: source_workspace.name })}
          </DialogTitle>
          <DialogDescription>{t('workspacePublications.acceptHelp')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {accept.error && (
            <p className={styles.error} role="alert">
              {errorMessage(accept.error)}
            </p>
          )}
          <Switch checked={auto} onCheckedChange={setAuto}>
            {t('workspacePublications.autoApply')}
          </Switch>
          <p className={styles.muted}>{t('workspacePublications.autoApplyHelp')}</p>
        </DialogBody>
        <DialogActions>
          <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
          <DialogConfirm disabled={accept.isPending} onClick={() => accept.mutate()}>
            {t('workspacePublications.accept')}
          </DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

const ApplyDialog = ({
  subscription: { id, source_workspace },
  version,
  onClose
}: DialogProps & { version: number }) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const preview = useQuery({
    queryKey: [...publicationsKey(workspace), 'subscriptions', id, 'preview', version],
    queryFn: () => api.subscriptions.preview({ workspace, id, version }),
    // A preview is of the workspace as it is now
    gcTime: 0,
    staleTime: 0
  });
  const apply = useMutation({
    mutationFn: () => api.subscriptions.apply({ workspace, id, version }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: publicationsKey(workspace) });
      onClose();
    }
  });
  const error = preview.error ?? apply.error;
  const { data } = preview;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('workspacePublications.applyTitle', {
              number: version,
              workspace: source_workspace.name
            })}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          {error && (
            <p className={styles.error} role="alert">
              {errorMessage(error)}
            </p>
          )}
          {preview.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
          {data && (
            <>
              <ul className={styles.list}>
                <li>{t('workspacePublications.applyAdded', { total: data.added })}</li>
                <li>{t('workspacePublications.applyExisting', { total: data.existing })}</li>
                <li>{t('workspacePublications.applyUpdated', { total: data.updated })}</li>
                {data.new_categories > 0 && (
                  <li>
                    {t('workspacePublications.applyCategories', { total: data.new_categories })}
                  </li>
                )}
              </ul>
              <StructureChanges changes={data.structure_changes} />
              {data.withdrawn > 0 && (
                <div>
                  <p>{t('workspacePublications.applyWithdrawn', { count: data.withdrawn })}</p>
                  <RecordTitles records={data.withdrawn_records} total={data.withdrawn} />
                </div>
              )}
              {data.mismatched_attributes.length > 0 && (
                <p>
                  {t('workspacePublications.mismatched', {
                    codes: data.mismatched_attributes.join(', ')
                  })}
                </p>
              )}
              <h3>{t('workspacePublications.schemaChanges')}</h3>
              {data.schema_changes.length === 0 && data.problems.length === 0 && (
                <p className={styles.muted}>{t('workspacePublications.noSchemaChanges')}</p>
              )}
              {/* Keeps its tables from shrinking in the scrolling column */}
              <div>
                <ModelReport
                  report={{
                    changes: data.schema_changes,
                    problems: data.problems,
                    value_losses: [],
                    notes: []
                  }}
                  problemsTitle={t('workspacePublications.schemaProblems')}
                />
              </div>
            </>
          )}
        </DialogBody>
        <DialogActions>
          <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
          <DialogConfirm
            disabled={!data || data.problems.length > 0 || apply.isPending}
            onClick={() => apply.mutate()}
          >
            {t('workspacePublications.apply')}
          </DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

const ErrorsDialog = ({
  subscription: { id },
  version,
  onClose
}: DialogProps & { version: number }) => {
  const workspace = useWorkspaceId();
  const errors = useQuery({
    queryKey: [...publicationsKey(workspace), 'subscriptions', id, 'errors', version],
    queryFn: () => api.subscriptions.errors({ workspace, id, version })
  });
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('workspacePublications.errorsIn', { number: version })}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {errors.error && (
            <p className={styles.error} role="alert">
              {errorMessage(errors.error)}
            </p>
          )}
          <ul className={styles.list}>
            {errors.data?.map(error => (
              <li key={`${error.source_id}/${error.field}/${error.message}`}>
                <strong>
                  {error.entity_id && error.entity_type_id ? (
                    <Link
                      to="/$workspace/catalog/$entityTypeId/$entityId"
                      params={{
                        workspace,
                        entityTypeId: error.entity_type_id,
                        entityId: error.entity_id
                      }}
                    >
                      {error.title ?? error.source_id}
                    </Link>
                  ) : (
                    (error.title ?? error.source_id)
                  )}
                </strong>{' '}
                {error.field && <code>{error.field.split(':')[0]}</code>} {error.message}
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogActions>
          <DialogConfirm onClick={onClose}>{t('common.close')}</DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

type Open =
  | { dialog: 'accept' | 'disconnect' | 'mapping' }
  | { dialog: 'apply' | 'errors'; version: PublicationVersion };

/** What one workspace offers or publishes to this one. */
export const SubscriptionItem = ({ subscription }: { subscription: WorkspaceSubscription }) => {
  const { id, status, source_workspace } = subscription;
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const headingId = useId();
  const versions = useQuery(publicationVersionsQuery(workspace, 'subscriptions', id));
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const refresh = () => client.invalidateQueries({ queryKey: publicationsKey(workspace) });

  const setAuto = useMutation({
    mutationFn: (auto_apply: boolean) => api.subscriptions.update({ workspace, id, auto_apply }),
    onSuccess: refresh
  });
  const disconnect = useMutation({
    mutationFn: () => api.subscriptions.disconnect({ workspace, id }),
    onSuccess: refresh
  });
  // An applied version can change everything shown of the workspace, its navigation included
  const applied = versions.data?.map(version => version.apply.applied_at).join();
  const appliedBefore = useRef(applied);
  useEffect(() => {
    if (appliedBefore.current !== undefined && appliedBefore.current !== applied) {
      void client.invalidateQueries();
    }
    appliedBefore.current = applied;
  }, [applied, client]);

  const error = versions.error ?? setAuto.error ?? disconnect.error;
  const waiting = status === 'active' ? versionToApply(versions.data ?? []) : undefined;

  return (
    <section className={styles.item} aria-labelledby={headingId}>
      <div className={styles.itemHeader}>
        <div>
          <h3 id={headingId}>{subscription.name}</h3>
          <p className={styles.muted}>
            {source_workspace.name} <code>{source_workspace.id}</code> ·{' '}
            {status === 'offered'
              ? t('workspacePublications.offered')
              : publicationStatusLabel(status)}
          </p>
        </div>
        <div className={styles.actions}>
          {status === 'offered' && (
            <>
              <Button size="sm" onClick={() => setOpen({ dialog: 'accept' })}>
                {t('workspacePublications.accept')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                tone="neutral"
                disabled={disconnect.isPending}
                onClick={() => disconnect.mutate()}
              >
                {t('workspacePublications.decline')}
              </Button>
            </>
          )}
          {waiting && (
            <Button size="sm" onClick={() => setOpen({ dialog: 'apply', version: waiting })}>
              {waiting.apply.status === null
                ? t('workspacePublications.reviewAndApply')
                : t('workspacePublications.applyAgain')}
            </Button>
          )}
          {status === 'active' &&
            Object.values(subscription.offered).some(items => items.length > 0) && (
              <Button
                size="sm"
                variant="outline"
                tone="neutral"
                onClick={() => setOpen({ dialog: 'mapping' })}
              >
                {t('workspacePublications.mapContent')}
              </Button>
            )}
          {status === 'active' && (
            <Button
              size="sm"
              variant="outline"
              tone="danger"
              onClick={() => setOpen({ dialog: 'disconnect' })}
            >
              {t('workspacePublications.disconnect')}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {errorMessage(error)}
        </p>
      )}
      {status === 'active' && (
        <div>
          <Switch
            checked={subscription.auto_apply}
            disabled={setAuto.isPending}
            onCheckedChange={checked => setAuto.mutate(checked)}
          >
            {t('workspacePublications.autoApply')}
          </Switch>
          <p className={styles.muted}>{t('workspacePublications.autoApplyHelp')}</p>
        </div>
      )}
      {versions.data && (
        <VersionTable
          versions={versions.data}
          appliedLabel={t('workspacePublications.appliedHere')}
          onShowErrors={version => setOpen({ dialog: 'errors', version })}
        />
      )}
      {open?.dialog === 'accept' && <AcceptDialog subscription={subscription} onClose={close} />}
      {open?.dialog === 'mapping' && <MappingDialog subscription={subscription} onClose={close} />}
      {open?.dialog === 'apply' && (
        <ApplyDialog subscription={subscription} version={open.version.number} onClose={close} />
      )}
      {open?.dialog === 'errors' && (
        <ErrorsDialog subscription={subscription} version={open.version.number} onClose={close} />
      )}
      {open?.dialog === 'disconnect' && (
        <ConfirmDialog
          title={t('workspacePublications.disconnectTitle', { workspace: source_workspace.name })}
          description={t('workspacePublications.disconnectHelp')}
          action={t('workspacePublications.disconnect')}
          onConfirm={() => disconnect.mutate()}
          onClose={close}
        />
      )}
    </section>
  );
};
