import { placeParts } from '../catalog/contentScope';
import { t } from '../i18n/i18n';
import type {
  ConflictResolution,
  ConflictStatus,
  ValueConflict
} from '@hyllahq/api-types/conflictsContract';
import { sourceLabel } from '../catalog/valueProvenance';

/** What each way of settling a conflict is called, and what it does, in the order offered. */
export const resolutionActions: {
  resolution: ConflictResolution;
  label: string;
  hint: string;
}[] = [
  {
    resolution: 'accept',
    get label() {
      return t('conflicts.useUpstream');
    },
    get hint() {
      return t('conflicts.showTheUpstreamValueAnd');
    }
  },
  {
    resolution: 'reject',
    get label() {
      return t('conflicts.keepMine');
    },
    get hint() {
      return t('conflicts.keepTheValueSetBy');
    }
  },
  {
    resolution: 'dismiss',
    get label() {
      return t('common.dismiss');
    },
    get hint() {
      return t('conflicts.keepBothAndLetThe');
    }
  }
];

export const statusLabels: Record<ConflictStatus, string> = {
  get open() {
    return t('conflicts.statusOpen');
  },
  get accepted() {
    return t('conflicts.statusAccepted');
  },
  get rejected() {
    return t('conflicts.statusRejected');
  },
  get dismissed() {
    return t('conflicts.statusDismissed');
  },
  get superseded() {
    return t('conflicts.statusSuperseded');
  }
};

/** The confirmation shown once a conflict is settled. */
export const resolvedMessage = (resolution: ConflictResolution, source: string) =>
  resolution === 'accept'
    ? t('conflicts.nowUsing', { source: sourceLabel(source) })
    : resolution === 'reject'
      ? t('conflicts.keptByHand')
      : t('conflicts.conflictDismissed');

/** Where on the record the values meet: the locale and the catalog or channel, if any. */
export const conflictScope = (conflict: Pick<ValueConflict, 'locale' | 'catalog' | 'channel'>) =>
  placeParts(conflict).join(' · ');
