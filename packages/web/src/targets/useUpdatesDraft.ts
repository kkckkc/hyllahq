import type { DeliverySend, DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import type {
  LiveSelection,
  LiveSettingsInput,
  WhenUnmatched
} from '@hyllahq/api-types/liveDelivery';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { savedViewsQuery } from '../catalog/views/savedViewQueries';
import { NO_CRITERIA, useCriteria } from '../criteria/useCriteria';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format } from '../i18n/i18n';
import {
  draftOf,
  newRecurrence,
  type RecurrenceDraft,
  recurrenceOf
} from '../recurring/recurrenceTime';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useTargetPreview } from './targetQueries';
import { type Updates, updatesOf } from './targetText';

const lacksDay = ({ type, days }: RecurrenceDraft) => type === 'weekdays' && days.length === 0;

/** How a target is updated, as it is being chosen. */
export const useUpdatesDraft = ({
  target,
  source,
  channel,
  locale,
  onlyLive,
  canSendChanges,
  lacksSources
}: {
  /** Null for a new one */
  target: DeliveryTarget | null;
  /** The target that is edited or copied; null for one made from nothing */
  source: DeliveryTarget | null;
  channel: string;
  locale: string;
  /** Whether the format cannot be sent releases */
  onlyLive: boolean;
  /** Whether the method and format can be sent only changes */
  canSendChanges: boolean;
  /** Whether attributes the format requires have no source */
  lacksSources: boolean;
}) => {
  const workspace = useWorkspaceId();
  const canEdit = useCan('schema.edit');
  // Choosing what is sent takes reading all of it
  const canPublish = useCan('data.view') && canEdit;
  const offset = format().utcOffset(new Date());
  const live = source?.live ?? null;
  const settings = live?.settings ?? null;
  const [chosen, setMode] = useState<Updates | null>(() => source && updatesOf(source));
  // One that is automatic already stays so, for its runs to tell what is wrong
  const holdsAutomatic = lacksSources && target?.live == null;
  const isTaken = (onlyLive && chosen === 'releases') || (holdsAutomatic && chosen === 'automatic');
  const mode = isTaken ? null : chosen;
  const [send, setSend] = useState<DeliverySend>(source?.send ?? 'everything');
  const [products, setProducts] = useState<'everything' | 'criteria'>(
    settings?.selection ? 'criteria' : 'everything'
  );
  const [chosenType, setChosenType] = useState(settings?.selection?.entity_type_id ?? '');
  const [viewId, setViewId] = useState(settings?.selection?.view_id ?? '');
  const [whenUnmatched, setWhenUnmatched] = useState<WhenUnmatched>(
    settings?.when_unmatched ?? 'remove'
  );
  const [recurrence, setRecurrence] = useState(() =>
    live ? draftOf(live.recurrence, offset) : newRecurrence()
  );
  const [sendsFull, setSendsFull] = useState(live !== null && live.full_recurrence !== null);
  const [fullRecurrence, setFullRecurrence] = useState<RecurrenceDraft>(() =>
    live?.full_recurrence
      ? draftOf(live.full_recurrence, offset)
      : { ...newRecurrence(), type: 'weekdays', days: [0], time: '03:00' }
  );
  /** Whether full deliveries of their own can be chosen, as the others hold only changes */
  const offersFull = canSendChanges && mode === 'automatic' && send === 'changes';
  const [runUnchanged, setRunUnchanged] = useState(settings?.run_unchanged ?? false);

  // Saving something else leaves the schedule and its owner alone
  const [touched, setTouched] = useState(false);
  const touching =
    <Value>(set: (value: Value) => void) =>
    (value: Value) => {
      setTouched(true);
      set(value);
    };

  const types = useQuery(entityTypesQuery(workspace));
  const typeId = chosenType || (types.data?.[0]?.id ?? '');
  const views = useQuery({ ...savedViewsQuery(workspace, typeId), enabled: typeId !== '' });
  const own = { channel, locale };
  const saved = settings?.selection?.entity_type_id === typeId ? settings : null;
  const view = views.data?.find(one => one.id === viewId);
  // A view of somebody else is not listed, but what it asks for is known
  const follows = viewId !== '' && saved?.selection?.view_id === viewId;
  const criteria = useCriteria({
    of: `${typeId}:${viewId}`,
    filter:
      viewId !== ''
        ? (view?.record_filter ?? (follows ? (saved?.criteria?.record_filter ?? null) : null))
        : (saved?.selection?.record_filter ?? NO_CRITERIA),
    own,
    editing: viewId === ''
  });
  const viewName = view?.name ?? (follows ? (saved?.criteria?.view ?? null) : null);
  const selectionWith = (record_filter: typeof criteria.filter): LiveSelection | null => {
    if (products === 'everything') return null;
    return viewId !== '' && criteria.draft === null
      ? { entity_type_id: typeId, view_id: viewId }
      : { entity_type_id: typeId, record_filter };
  };
  const incomplete =
    mode === 'automatic' &&
    ((products === 'criteria' && (typeId === '' || criteria.unfinished)) ||
      lacksDay(recurrence) ||
      (offersFull && sendsFull && lacksDay(fullRecurrence)));
  const preview = useTargetPreview(
    channel,
    locale,
    mode === 'automatic' && canPublish && typeId !== '' && !criteria.unfinished
      ? selectionWith(criteria.counted)
      : null
  );

  const chosenSettings = (): LiveSettingsInput => ({
    recurrence: recurrenceOf(recurrence, offset),
    full_recurrence: offersFull && sendsFull ? recurrenceOf(fullRecurrence, offset) : null,
    selection: selectionWith(criteria.filter),
    when_unmatched: whenUnmatched,
    run_unchanged: runUnchanged
  });
  return {
    canPublish,
    mode,
    setMode,
    /** Whether it cannot be made automatic yet */
    holdsAutomatic,
    send,
    setSend,
    products,
    setProducts: touching(setProducts),
    typeId,
    types,
    chooseType: touching((type: string) => {
      setChosenType(type);
      setViewId('');
    }),
    views,
    view,
    viewId,
    viewName,
    setViewId: touching(setViewId),
    whenUnmatched,
    setWhenUnmatched: touching(setWhenUnmatched),
    recurrence,
    setRecurrence: touching(setRecurrence),
    offersFull,
    sendsFull,
    setSendsFull: touching(setSendsFull),
    fullRecurrence,
    setFullRecurrence: touching(setFullRecurrence),
    runUnchanged,
    setRunUnchanged: touching(setRunUnchanged),
    own,
    criteria: { ...criteria, change: touching(criteria.change) },
    incomplete,
    preview,
    /** What is chosen, as the API has it */
    chosenSettings,
    /** What to save for the target that is edited: undefined leaves it as it is */
    liveOf: (target: DeliveryTarget | null): LiveSettingsInput | null | undefined => {
      if (!canPublish) return undefined;
      if (mode !== 'automatic') return target?.live ? null : undefined;
      return target?.live && !touched ? undefined : chosenSettings();
    }
  };
};

export type UpdatesDraft = ReturnType<typeof useUpdatesDraft>;
