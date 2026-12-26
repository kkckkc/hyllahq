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
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PublicationSchedule } from '../recurring/PublicationSchedule';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ConfirmDialog } from './ConfirmDialog';
import { isByCriteria, publicationStatusLabel } from './publicationFormat';
import { PublicationCriteriaDialog } from './PublicationCriteriaDialog';
import { publicationsKey, publicationVersionsQuery } from './publicationQueries';
import { RecordTitles } from './RecordTitles';
import { StructureChanges } from './StructureChanges';
import styles from './SharedWorkspaces.module.css';
import { VersionTable } from './VersionTable';

/** What is published of one record type: the criteria in words, or how many records. */
const SelectionText = ({
  selection: { entity_type_id, ids, record_filter, view_id, view }
}: {
  selection: WorkspacePublication['selections'][number];
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace));
  const type = types.data?.find(one => one.id === entity_type_id)?.label ?? t('common.unknown');
  if (ids !== undefined) {
    return <>{t('workspacePublications.selectedRecords', { type, count: ids.length })}</>;
  }
  const criteria = view?.record_filter ?? record_filter;
  if (criteria === undefined) {
    return <span role="alert">{t('workspacePublications.viewUnavailable', { type })}</span>;
  }
  return (
    <>
      <CriteriaSummary criteria={{ entity_type_id, record_filter: criteria }} />
      {view && view_id !== undefined && (
        <p className={styles.muted}>
          {t('workspacePublications.followsView')}{' '}
          <Link to="/$workspace/views/$viewId" params={{ workspace, viewId: view_id }}>
            {view.name}
          </Link>
        </p>
      )}
    </>
  );
};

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
              <ul className={styles.list}>
                <li>{t('workspacePublications.previewAdded', { total: preview.data.added })}</li>
                {preview.data.updated !== null && (
                  <li>
                    {t('workspacePublications.previewUpdated', { total: preview.data.updated })}
                  </li>
                )}
                {preview.data.referenced !== null && (
                  <li>
                    {t('workspacePublications.referencedRecords', {
                      total: preview.data.referenced
                    })}
                  </li>
                )}
                {preview.data.kept > 0 && (
                  <li>{t('workspacePublications.previewKept', { count: preview.data.kept })}</li>
                )}
              </ul>
              {preview.data.updated === null && (
                <p className={styles.muted}>{t('workspacePublications.countedLater')}</p>
              )}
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
  const versions = useQuery(publicationVersionsQuery(workspace, 'publications', id));
  const [open, setOpen] = useState<'publish' | 'stop' | null>(null);
  const [edited, setEdited] = useState<WorkspacePublication['selections'][number]>();
  const types = useQuery(entityTypesQuery(workspace));
  const typeLabel = (type: string) =>
    types.data?.find(one => one.id === type)?.label ?? t('common.unknown');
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
  const setWithdraws = useMutation({
    mutationFn: (withdraw_unmatched: boolean) =>
      api.publications.update({
        workspace,
        id,
        name: publication.name,
        selections,
        withdraw_unmatched
      }),
    onSuccess: refresh
  });
  const error =
    versions.error ?? offer.error ?? stop.error ?? reinstate.error ?? setWithdraws.error;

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
              <SelectionText selection={selection} />
              {isByCriteria(selection) && (
                <Button
                  size="sm"
                  variant="outline"
                  tone="neutral"
                  aria-label={t('workspacePublications.editCriteriaOf', {
                    type: typeLabel(selection.entity_type_id)
                  })}
                  onClick={() => setEdited(selection)}
                >
                  {t(selection.view ? 'conditions.editCopy' : 'conditions.editCriteria')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {selections.some(isByCriteria) && (
        <div>
          <Switch
            checked={publication.withdraw_unmatched}
            disabled={setWithdraws.isPending}
            onCheckedChange={checked => setWithdraws.mutate(checked)}
          >
            {t('workspacePublications.withdrawUnmatched')}
          </Switch>
          <p className={styles.muted}>{t('workspacePublications.withdrawUnmatchedHelp')}</p>
        </div>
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
      <PublicationSchedule publication={publication} />
      {versions.data && (
        <VersionTable versions={versions.data} appliedLabel={t('workspacePublications.applied')} />
      )}
      {edited && (
        <PublicationCriteriaDialog
          publication={publication}
          selection={edited}
          type={typeLabel(edited.entity_type_id)}
          onClose={() => setEdited(undefined)}
        />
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
