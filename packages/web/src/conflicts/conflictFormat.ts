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
    label: 'Use upstream',
    hint: 'Show the upstream value and set the value set by hand aside'
  },
  {
    resolution: 'reject',
    label: 'Keep mine',
    hint: 'Keep the value set by hand and reject the upstream value until it changes again'
  },
  {
    resolution: 'dismiss',
    label: 'Dismiss',
    hint: 'Keep both and let the precedence of the attribute decide'
  }
];

export const statusLabels: Record<ConflictStatus, string> = {
  open: 'Open',
  accepted: 'Upstream used',
  rejected: 'Kept by hand',
  dismissed: 'Dismissed',
  superseded: 'Superseded'
};

/** The confirmation shown once a conflict is settled. */
export const resolvedMessage = (resolution: ConflictResolution, source: string) =>
  resolution === 'accept'
    ? `Now using the value from ${sourceLabel(source)}`
    : resolution === 'reject'
      ? 'Kept the value set by hand'
      : 'Conflict dismissed';

/** Where on the record the values meet: the locale and channel, or nothing when not scoped. */
export const conflictScope = (conflict: Pick<ValueConflict, 'locale' | 'channel'>) =>
  [conflict.locale, conflict.channel].filter(scope => scope !== '*').join(' · ');
