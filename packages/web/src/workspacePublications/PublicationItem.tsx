import type { WorkspacePublication } from '@hyllahq/api-types/workspacePublicationsContract';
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ConfirmDialog } from './ConfirmDialog';
import { publicationStatusLabel, selectionLabel } from './publicationFormat';
import { publicationsKey, publicationVersionsQuery } from './publicationQueries';
import { RecordTitles } from './RecordTitles';
import { StructureChanges } from './StructureChanges';
import styles from './SharedWorkspaces.module.css';
import { VersionTable } from './VersionTable';

/** Names what is withdrawn before a version is published. */
const PublishDialog = ({
  publication: { id, target_workspace },
  onClose
}: {
  publication: WorkspacePublication;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const preview = useQuery({
    queryKey: [...publicationsKey(workspace), 'publications', id, 'preview'],
    queryFn: () => api.publications.preview({ workspace, id }),
    // A preview is of the records as they are now
    gcTime: 0,
    staleTime: 0
  });
  const publish = useMutation({
    mutationFn: () => api.publications.publish({ workspace, id }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: publicationsKey(workspace) });
      onClose();
    }
  });
  const error = preview.error ?? publish.error;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('workspacePublications.publishVersion')}: {target_workspace}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          {error && (
            <p className={styles.error} role="alert">
              {errorMessage(error)}
            </p>
          )}
          {preview.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
          {preview.data && (
            <>
              <p>{t('workspacePublications.previewRecords', { count: preview.data.records })}</p>
              <p>{t('workspacePublications.previewAdded', { total: preview.data.added })}</p>
              <StructureChanges changes={preview.data.structure_changes} />
              {preview.data.withdrawn > 0 && (
                <div>
                  <p>
                    {t('workspacePublications.previewWithdrawn', { count: preview.data.withdrawn })}
                  </p>
                  <RecordTitles
                    records={preview.data.withdrawn_records}
                    total={preview.data.withdrawn}
                  />
                </div>
              )}
            </>
          )}
        </DialogBody>
        <DialogActions>
          <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
          <DialogConfirm
            disabled={!preview.data || publish.isPending}
            onClick={() => publish.mutate()}
          >
            {t('workspacePublications.publish')}
          </DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

/** What is published to one workspace. */
export const PublicationItem = ({ publication }: { publication: WorkspacePublication }) => {
  const { id, status, selections, target_workspace } = publication;
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const headingId = useId();
  const types = useQuery(entityTypesQuery(workspace));
  const versions = useQuery(publicationVersionsQuery(workspace, 'publications', id));
  const [open, setOpen] = useState<'publish' | 'stop' | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: publicationsKey(workspace) });

  const offer = useMutation({
    mutationFn: () => api.publications.offer({ workspace, id }),
    onSuccess: refresh
  });
  const stop = useMutation({
    mutationFn: () => api.publications.delete({ workspace, id }),
    onSuccess: refresh
  });
  const reinstate = useMutation({
    mutationFn: (record: string) =>
      api.publications.reinstate({ workspace, id, record_ids: [record] }),
    onSuccess: refresh
  });
  const error = versions.error ?? offer.error ?? stop.error ?? reinstate.error;
  const typeLabel = (typeId: string) =>
    types.data?.find(type => type.id === typeId)?.label ?? t('common.unknown');

  return (
    <section className={styles.item} aria-labelledby={headingId}>
      <div className={styles.itemHeader}>
        <div>
          <h3 id={headingId}>{publication.name}</h3>
          <p className={styles.muted}>
            <code>{target_workspace}</code> · {publicationStatusLabel(status)}
          </p>
        </div>
        <div className={styles.actions}>
          {(status === 'declined' || status === 'disconnected') && (
            <Button
              size="sm"
              variant="outline"
              disabled={offer.isPending}
              onClick={() => offer.mutate()}
            >
              {t('workspacePublications.offerAgain')}
            </Button>
          )}
          <Button
            size="sm"
            disabled={selections.length === 0 || publication.latest_version?.status === 'capturing'}
            onClick={() => setOpen('publish')}
          >
            {t('workspacePublications.publishVersion')}
          </Button>
          <Button size="sm" variant="outline" tone="danger" onClick={() => setOpen('stop')}>
            {t('workspacePublications.stop')}
          </Button>
        </div>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {errorMessage(error)}
        </p>
      )}
      {selections.length === 0 ? (
        <p className={styles.muted}>{t('workspacePublications.nothingSelected')}</p>
      ) : (
        <ul className={styles.list}>
          {selections.map(selection => (
            <li key={selection.entity_type_id}>
              {selectionLabel(selection, typeLabel(selection.entity_type_id))}
            </li>
          ))}
        </ul>
      )}
      {publication.withdrawn.length > 0 && (
        <div>
          <h4>{t('workspacePublications.heldBack')}</h4>
          <ul className={styles.held}>
            {publication.withdrawn.map(record => (
              <li key={record.id}>
                {record.title ?? record.id}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${t('workspacePublications.reinstate')}: ${record.title ?? record.id}`}
                  disabled={reinstate.isPending}
                  onClick={() => reinstate.mutate(record.id)}
                >
                  {t('workspacePublications.reinstate')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {versions.data && (
        <VersionTable versions={versions.data} appliedLabel={t('workspacePublications.applied')} />
      )}
      {open === 'publish' && (
        <PublishDialog publication={publication} onClose={() => setOpen(null)} />
      )}
      {open === 'stop' && (
        <ConfirmDialog
          title={t('workspacePublications.stopTitle', { workspace: target_workspace })}
          description={t('workspacePublications.stopHelp')}
          action={t('workspacePublications.stop')}
          onConfirm={() => stop.mutate()}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
};
