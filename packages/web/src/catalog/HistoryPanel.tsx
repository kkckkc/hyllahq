import { Button } from '@hyllahq/components/Button';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { invalidateAssetData } from '../assets/assetCache';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { describeChange } from './historyChanges';
import styles from './HistoryPanel.module.css';
import {
  HISTORY_PAGE_SIZE,
  historyCompareQuery,
  historyListQuery,
  historyVersionQuery
} from './historyQueries';
import { relativeTime } from './relativeTime';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const Changes = ({
  changes,
  attributeName
}: {
  changes: Parameters<typeof describeChange>[0][];
  attributeName: (id: string) => string;
}) => {
  if (changes.length === 0) return <p className={styles.muted}>Nothing differs.</p>;
  return (
    <ul className={styles.changes}>
      {changes.map(change => {
        const line = describeChange(change, { attribute: attributeName });
        return (
          <li key={`${change.kind}:${change.target_key}`}>
            <span className={styles.label}>{line.label}</span>{' '}
            {line.before !== undefined && <span className={styles.old}>{line.before}</span>}
            {line.before !== undefined && line.after !== undefined && ' → '}
            {line.after !== undefined && <span>{line.after}</span>}
          </li>
        );
      })}
    </ul>
  );
};

/**
 * The versions of a record. One version is shown with what it changed; two are compared. A
 * version can be restored, which writes a new version and keeps the others.
 */
export const HistoryPanel = ({ entityId, canEdit }: { entityId: string; canEdit: boolean }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [restoring, setRestoring] = useState<number | null>(null);

  const versions = useQuery(historyListQuery(workspace, entityId, page));
  const attributes = useQuery(attributesQuery(workspace));
  const attributeName = (id: string) =>
    (attributes.data ?? []).find(attribute => attribute.id === id)?.label ?? id;

  const [from, to] = [...selected].sort((a, b) => a - b);
  const comparing = from !== undefined && to !== undefined;
  const single = selected.length === 1 ? selected[0] : undefined;
  const detail = useQuery({
    ...historyVersionQuery(workspace, entityId, single ?? 0),
    enabled: single !== undefined
  });
  const comparison = useQuery({
    ...historyCompareQuery(workspace, entityId, from ?? 0, to ?? 0),
    enabled: comparing
  });

  const restore = useMutation({
    mutationFn: (sequence: number) => api.history.restore({ workspace, id: entityId, sequence }),
    onSuccess: async result => {
      setRestoring(null);
      setSelected([]);
      setPage(1);
      toasts.add({
        title: result.sequence === null ? 'Already as it was' : 'Version restored'
      });
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
      await invalidateAssetData(queryClient, workspace);
    }
  });

  const toggle = (sequence: number) =>
    setSelected(current =>
      current.includes(sequence)
        ? current.filter(item => item !== sequence)
        : [...current.slice(-1), sequence]
    );

  // Versions from before a merge, on either record, cannot be restored
  const canRestore = (sequence: number) =>
    canEdit &&
    versions.data?.items.find(version => version.sequence === sequence)?.restorable !== false;

  const total = versions.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));

  return (
    <div className={styles.panel}>
      <div className={styles.list}>
        <ul className={styles.items} aria-label="Versions">
          {(versions.data?.items ?? []).map(version => (
            <li
              key={version.sequence}
              className={styles.row}
              data-selected={selected.includes(version.sequence)}
            >
              <input
                type="checkbox"
                aria-label={`Select version ${version.sequence}`}
                checked={selected.includes(version.sequence)}
                onChange={() => toggle(version.sequence)}
              />
              <button
                type="button"
                className={styles.rowText}
                onClick={() => setSelected([version.sequence])}
              >
                <span className={styles.sequence}>Version {version.sequence}</span>
                <span className={styles.muted}>
                  {relativeTime(version.created_at)} · {version.change_count}{' '}
                  {version.change_count === 1 ? 'change' : 'changes'}
                  {version.message ? ` · ${version.message}` : ''}
                  {version.token === null ? '' : ` · API token ${version.token}`}
                  {version.merged_record === null
                    ? ''
                    : ` · of merged record ${version.merged_record}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {versions.isSuccess && total === 0 && (
          <p className={styles.empty}>This record has no versions yet.</p>
        )}
        {pages > 1 && (
          <div className={styles.pager}>
            <Button
              variant="ghost"
              tone="neutral"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Newer
            </Button>
            <span className={styles.muted}>
              Page {page} of {pages}
            </span>
            <Button
              variant="ghost"
              tone="neutral"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              Older
            </Button>
          </div>
        )}
      </div>

      <section className={styles.detail} aria-label="Version details">
        {selected.length === 0 && (
          <p className={styles.muted}>
            Select a version to see what it changed, or two to compare them.
          </p>
        )}
        {single !== undefined && (
          <>
            <div className={styles.detailHead}>
              <h2 className={styles.detailTitle}>Version {single}</h2>
              {canRestore(single) && (
                <Button variant="outline" tone="neutral" onClick={() => setRestoring(single)}>
                  Restore this version
                </Button>
              )}
            </div>
            {detail.data && <Changes changes={detail.data.changes} attributeName={attributeName} />}
          </>
        )}
        {comparing && (
          <>
            <div className={styles.detailHead}>
              <h2 className={styles.detailTitle}>
                Version {from} compared with version {to}
              </h2>
              {canRestore(from) && (
                <Button variant="outline" tone="neutral" onClick={() => setRestoring(from)}>
                  Restore version {from}
                </Button>
              )}
            </div>
            {comparison.data && (
              <Changes changes={comparison.data.changes} attributeName={attributeName} />
            )}
          </>
        )}
      </section>

      <ConfirmDialog
        open={restoring !== null}
        title={`Restore version ${restoring}?`}
        description="The record returns to how it was then. This is saved as a new version, so nothing is lost."
        error={restore.isError ? errorMessage(restore.error) : undefined}
        pending={restore.isPending}
        confirmLabel="Restore"
        onConfirm={() => restoring !== null && restore.mutate(restoring)}
        onClose={() => {
          setRestoring(null);
          restore.reset();
        }}
      />
    </div>
  );
};
