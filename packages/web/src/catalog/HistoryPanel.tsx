import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { actorKind, groupByDay, timeLabel } from '../audit/auditDisplay';
import { currentUserQuery } from '../auth/session';
import { useCan } from '../auth/workspaceAccess';
import { hueOf, initialsOf } from '../home/actorAvatar';
import { membersQuery } from '../members/memberQueries';
import { invalidateAssetData } from '../assets/assetCache';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { HistoryChange, HistoryVersion } from '@hyllahq/api-types/historyContract';
import { describeChange, referencedRecords } from './historyChanges';
import { useRecordNames } from '../attributeTypes/useRecordNames';
import type { NameResolvers } from '../attributeTypes/formatStoredValue';
import styles from './HistoryPanel.module.css';
import {
  HISTORY_PAGE_SIZE,
  historyCompareQuery,
  historyListQuery,
  historyVersionQuery
} from './historyQueries';
import { relativeTime } from './relativeTime';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const GROUPS: {
  key: string;
  kinds: HistoryChange['kind'][];
  title: () => string;
}[] = [
  { key: 'record', kinds: ['field'], title: () => t('common.record') },
  { key: 'values', kinds: ['value'], title: () => t('common.values') },
  {
    key: 'classification',
    kinds: ['catalog', 'category', 'relation'],
    title: () => t('catalog.classification')
  },
  {
    key: 'identifiers',
    kinds: ['identifier'],
    title: () => t('catalog.identifiers')
  },
  {
    key: 'assets',
    kinds: ['asset', 'asset_hidden', 'asset_alt'],
    title: () => t('common.assets')
  },
  { key: 'conflicts', kinds: ['conflict'], title: () => t('common.conflicts') }
];

const Changes = ({
  changes,
  attributeName,
  attributeOf,
  resolve
}: {
  changes: HistoryChange[];
  attributeName: (id: string) => string;
  attributeOf: (id: string) => Attribute | undefined;
  resolve: NameResolvers;
}) => {
  if (changes.length === 0) return <p className={styles.nothing}>{t('catalog.nothingDiffers')}</p>;
  return (
    <>
      {GROUPS.map(group => {
        const lines = changes
          .filter(change => group.kinds.includes(change.kind))
          .map(change => ({
            key: `${change.kind}:${change.target_key}`,
            line: describeChange(change, {
              attribute: attributeName,
              attributeOf,
              resolve
            })
          }));
        if (lines.length === 0) return null;
        return (
          <section key={group.key} className={styles.group} aria-label={group.title()}>
            <div className={styles.groupHead}>
              <h3 className={styles.groupTitle}>{group.title()}</h3>
              <span className={styles.muted}>
                {t('catalog.changeCount', { count: lines.length })}
              </span>
            </div>
            <ul className={styles.changes}>
              {lines.map(({ key, line }) => (
                <li key={key} className={styles.change}>
                  <span className={styles.label}>{line.label}</span>
                  <span className={styles.diff}>
                    <span className={styles.old} data-empty={line.before === undefined}>
                      <span aria-hidden="true">− </span>
                      {line.before ?? t('catalog.emptyValue')}
                    </span>
                    <span className={styles.new} data-empty={line.after === undefined}>
                      <span aria-hidden="true">+ </span>
                      {line.after ?? t('catalog.emptyValue')}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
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
  const canSeeMembers = useCan('members.manage');
  const members = useQuery({
    ...membersQuery(workspace),
    enabled: canSeeMembers
  });
  const user = useQuery(currentUserQuery);
  const whoOf = (version: HistoryVersion) => {
    const kind = actorKind(version);
    if (version.actor === null) return version.job ?? t('common.system');
    if (kind === 'token') return version.token ?? t('audit.actorToken');
    return (
      members.data?.find(member => member.user_id === version.actor)?.display_name ??
      (version.actor === user.data?.id ? user.data.display_name : undefined) ??
      t('catalog.aMember')
    );
  };
  const attributeName = (id: string) =>
    (attributes.data ?? []).find(attribute => attribute.id === id)?.label ?? id;

  const attributeOf = (id: string) => (attributes.data ?? []).find(item => item.id === id);

  const [from, to] = [...selected].sort((a, b) => a - b);
  const comparing = from !== undefined && to !== undefined;
  const single = selected.length === 1 ? selected[0] : undefined;
  const chosen = versions.data?.items.find(version => version.sequence === single);
  const detail = useQuery({
    ...historyVersionQuery(workspace, entityId, single ?? 0),
    enabled: single !== undefined
  });
  const comparison = useQuery({
    ...historyCompareQuery(workspace, entityId, from ?? 0, to ?? 0),
    enabled: comparing
  });
  const resolve = useRecordNames(
    workspace,
    referencedRecords(
      [...(detail.data?.changes ?? []), ...(comparison.data?.changes ?? [])],
      attributeOf
    )
  );

  const restore = useMutation({
    mutationFn: (sequence: number) => api.history.restore({ workspace, id: entityId, sequence }),
    onSuccess: async result => {
      setRestoring(null);
      setSelected([]);
      setPage(1);
      toasts.add({
        title: result.sequence === null ? t('catalog.alreadyAsItWas') : t('catalog.versionRestored')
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

  const latest = versions.data?.items[0]?.sequence;
  const total = versions.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));

  return (
    <div className={styles.panel}>
      <div className={styles.list}>
        {groupByDay(versions.data?.items ?? [], new Date()).map(group => (
          <div key={group.day}>
            <div className={styles.day}>{group.day}</div>
            <ul className={styles.items} aria-label={`${t('catalog.versions')} · ${group.day}`}>
              {group.entries.map(version => {
                const who = whoOf(version);
                const kind = actorKind(version);
                const isSelected = selected.includes(version.sequence);
                return (
                  <li
                    key={version.sequence}
                    className={styles.row}
                    data-selected={isSelected}
                    data-current={version.sequence === latest}
                  >
                    <input
                      type="checkbox"
                      aria-label={t('catalog.selectVersion', {
                        sequence: version.sequence
                      })}
                      checked={isSelected}
                      onChange={() => toggle(version.sequence)}
                    />
                    <button
                      type="button"
                      className={styles.rowButton}
                      aria-pressed={isSelected}
                      onClick={() => setSelected([version.sequence])}
                    >
                      <span
                        className={styles.avatar}
                        data-kind={kind}
                        style={
                          kind === 'person'
                            ? { background: `oklch(0.5 0.1 ${hueOf(who)})` }
                            : undefined
                        }
                        aria-hidden="true"
                      >
                        {initialsOf(who)}
                      </span>
                      <span className={styles.rowText}>
                        <span className={styles.rowHead}>
                          <span className={styles.sequence}>{`v${version.sequence}`}</span>
                          <span className={styles.who}>{who}</span>
                          {kind !== 'person' && (
                            <span className={styles.tag}>
                              {kind === 'token' ? t('audit.actorToken') : t('audit.actorSystem')}
                            </span>
                          )}
                        </span>
                        <span className={styles.summary}>
                          {t('catalog.changeCount', {
                            count: version.change_count
                          })}
                          {version.message ? ` · ${version.message}` : ''}
                          {version.merged_record === null
                            ? ''
                            : t('catalog.ofMergedRecord', {
                                merged_record: version.merged_record
                              })}
                        </span>
                      </span>
                      <span className={styles.time}>{timeLabel(version.created_at)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {versions.isSuccess && total === 0 && (
          <p className={styles.empty}>{t('catalog.thisRecordHasNoVersions')}</p>
        )}
        {pages > 1 && (
          <div className={styles.pager}>
            <Button
              variant="ghost"
              tone="neutral"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t('catalog.newer')}
            </Button>
            <span className={styles.muted}>{t('catalog.pageOf', { page, pages })}</span>
            <Button
              variant="ghost"
              tone="neutral"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              {t('catalog.older')}
            </Button>
          </div>
        )}
      </div>

      <section className={styles.detail} aria-label={t('catalog.versionDetails')}>
        {selected.length === 0 && (
          <p className={styles.nothing}>{t('catalog.selectAVersionToSee')}</p>
        )}
        {single !== undefined && (
          <>
            <div className={styles.detailHead}>
              <div className={styles.detailTitles}>
                <h2 className={styles.detailTitle}>{t('catalog.version2', { single })}</h2>
                {chosen && (
                  <span className={styles.muted}>
                    {whoOf(chosen)} · {relativeTime(chosen.created_at)}
                  </span>
                )}
              </div>
              {detail.data && (
                <span className={styles.muted}>
                  {t('catalog.changeCount', {
                    count: detail.data.changes.length
                  })}
                </span>
              )}
              {canRestore(single) && (
                <Button onClick={() => setRestoring(single)}>
                  {t('catalog.restoreThisVersion')}
                </Button>
              )}
            </div>
            {detail.data && (
              <Changes
                changes={detail.data.changes}
                attributeName={attributeName}
                attributeOf={attributeOf}
                resolve={resolve}
              />
            )}
          </>
        )}
        {comparing && (
          <>
            <div className={styles.detailHead}>
              <div className={styles.detailTitles}>
                <h2 className={styles.detailTitle}>
                  {t('catalog.versionComparedWithVersion', { from, to })}
                </h2>
              </div>
              {comparison.data && (
                <span className={styles.muted}>
                  {t('catalog.changeCount', {
                    count: comparison.data.changes.length
                  })}
                </span>
              )}
              {canRestore(from) && (
                <Button onClick={() => setRestoring(from)}>
                  {t('catalog.restoreVersion', { from })}
                </Button>
              )}
            </div>
            {comparison.data && (
              <Changes
                changes={comparison.data.changes}
                attributeName={attributeName}
                attributeOf={attributeOf}
                resolve={resolve}
              />
            )}
          </>
        )}
      </section>

      <ConfirmDialog
        open={restoring !== null}
        title={t('catalog.restoreVersion2', { restoring })}
        description={t('catalog.theRecordReturnsToHow')}
        error={restore.isError ? errorMessage(restore.error) : undefined}
        pending={restore.isPending}
        confirmLabel={t('catalog.restore')}
        onConfirm={() => restoring !== null && restore.mutate(restoring)}
        onClose={() => {
          setRestoring(null);
          restore.reset();
        }}
      />
    </div>
  );
};
