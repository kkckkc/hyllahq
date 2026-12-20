import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import type {
  PublicationStatus,
  PublicationVersion
} from '@hyllahq/api-types/workspacePublicationsContract';
import { t } from '../i18n/i18n';

/** Whether a job is capturing or applying the version. */
export const isInProgress = ({ status, apply }: PublicationVersion) =>
  status === 'capturing' || apply.status === 'waiting' || apply.status === 'running';

/** The version the receiving workspace can apply: the newest that is ready, unless it is done. */
export const versionToApply = (versions: readonly PublicationVersion[]) => {
  const newest = versions.find(version => version.status === 'ready');
  if (newest === undefined || isInProgress(newest)) return undefined;
  return newest.apply.status === 'done' && newest.apply.failed_records === 0 ? undefined : newest;
};

/**
 * The mappings to save: what was chosen for what is offered, and what was chosen before for what
 * the latest version has no content for. Only targets that still exist, each used once.
 */
export const mappingsToSave = (
  offered: readonly { code: string }[],
  chosen: ReadonlyMap<string, string>,
  own: readonly { code: string }[]
) => {
  const offeredCodes = new Set(offered.map(item => item.code));
  const targets = new Set(own.map(item => item.code));
  const pairs = [...chosen]
    .filter(([, target]) => targets.has(target))
    // What is offered was chosen with its target in view, so it goes first
    .toSorted(([a], [b]) => Number(offeredCodes.has(b)) - Number(offeredCodes.has(a)));
  const used = new Set<string>();
  return pairs.flatMap(([source, target]) => {
    if (used.has(target)) return [];
    used.add(target);
    return [{ source, target }];
  });
};

export const publicationStatusLabel = (status: PublicationStatus) =>
  ({
    offered: () => t('workspacePublications.status_offered'),
    active: () => t('workspacePublications.status_active'),
    declined: () => t('workspacePublications.status_declined'),
    disconnected: () => t('workspacePublications.status_disconnected')
  })[status]();

export const versionStatusLabel = ({ status }: PublicationVersion) =>
  ({
    capturing: () => t('workspacePublications.capturing'),
    ready: () => t('workspacePublications.ready'),
    failed: () => t('workspacePublications.failed')
  })[status]();

export const applyStatusLabel = ({ apply }: PublicationVersion) =>
  apply.status === null
    ? t('workspacePublications.notApplied')
    : {
        waiting: () => t('workspacePublications.applyWaiting'),
        running: () => t('workspacePublications.applyRunning'),
        done: () => t('workspacePublications.applyDone'),
        failed: () => t('workspacePublications.applyFailed')
      }[apply.status]();

export const selectionLabel = (selection: BulkSelection, type: string) =>
  selection.ids === undefined
    ? t('workspacePublications.selectedFilter', { type })
    : t('workspacePublications.selectedRecords', { type, count: selection.ids.length });

/** Whether records can be added to what is published of their type: both are lists of records. */
export const canAddTo = (selections: readonly BulkSelection[], chosen: BulkSelection) => {
  const current = selections.find(one => one.entity_type_id === chosen.entity_type_id);
  return current === undefined || (current.ids !== undefined && chosen.ids !== undefined);
};

/** The selections with the chosen records added to, or in place of, those of their type. */
export const withSelection = (
  selections: readonly BulkSelection[],
  chosen: BulkSelection,
  mode: 'add' | 'replace'
): BulkSelection[] => {
  const current = selections.find(one => one.entity_type_id === chosen.entity_type_id);
  const others = selections.filter(one => one !== current);
  if (mode === 'add' && current?.ids !== undefined && chosen.ids !== undefined) {
    return [...others, { ...chosen, ids: [...new Set([...current.ids, ...chosen.ids])] }];
  }
  return [...others, chosen];
};
