import type { ChangeEvent } from '@hyllahq/api-types/eventsContract';
import type { HomeActivityKind } from '@hyllahq/api-types/homeContract';

/** One line of recent activity, before names and titles are looked up. */
export type ActivityGroup = {
  id: string;
  kind: HomeActivityKind;
  type: string;
  occurred_at: string;
  actor: string | null;
  token: string | null;
  job: string | null;
  /** The records changed, in the order first changed. */
  records: string[];
  subject: ChangeEvent['subject'];
};

/**
 * Recent activity from change events, oldest first, as items newest first: what one background job
 * changed is one item, and so is each other change set.
 */
export const groupActivity = (
  events: readonly ChangeEvent[],
  jobKinds: ReadonlyMap<string, HomeActivityKind>,
  limit: number
): ActivityGroup[] => {
  const groups = new Map<string, ActivityGroup>();
  for (const event of events) {
    const key = event.job === null ? `set:${event.sequence}` : `job:${event.job}`;
    const isRecord = event.subject.kind === 'record';
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, {
        id: key,
        kind:
          event.job === null
            ? event.topic === 'configuration'
              ? 'configuration'
              : 'record'
            : (jobKinds.get(event.job) ?? 'job'),
        type: event.type,
        occurred_at: event.occurred_at,
        actor: event.actor,
        token: event.token,
        job: event.job,
        records: isRecord ? [event.subject.id] : [],
        subject: event.subject
      });
      continue;
    }
    group.occurred_at = event.occurred_at;
    if (isRecord && !group.records.includes(event.subject.id)) {
      group.records.push(event.subject.id);
      // A change set about records and definitions is listed by its first record
      if (group.subject.kind !== 'record') {
        group.subject = event.subject;
        group.type = event.type;
        if (group.kind === 'configuration') group.kind = 'record';
      }
    }
  }
  return [...groups.values()]
    .toSorted((a, b) => b.occurred_at.localeCompare(a.occurred_at))
    .slice(0, limit);
};
