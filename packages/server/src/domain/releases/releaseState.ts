import type { PublicationData } from './db/releasesDatabase';

export type PublicationState = PublicationData['state'];
type PartState = {
  state: PublicationState;
  targets: readonly Pick<PublicationData['targets'][number], 'status'>[];
};

/** While any part is in one of these, so is the release. The first that is found counts. */
export const UNDERWAY = [
  'checking',
  'confirming',
  'publishing',
  'waiting_reviews',
  'waiting_approval',
  'scheduled',
  'checked'
] as const satisfies readonly PublicationState[];

export const isUnderway = (state: PublicationState) => UNDERWAY.some(known => known === state);

/** The targets hold everything already, so there was nothing to send. */
const isUpToDate = ({ state, targets }: PartState) =>
  state === 'blocked' &&
  targets.length > 0 &&
  targets.every(target => target.status === 'unchanged');

/** How far a release has come, from its channel releases. */
export const releaseState = (parts: readonly PartState[]): PublicationState => {
  const states = new Set(parts.map(part => part.state));
  const underway = UNDERWAY.find(state => states.has(state));
  if (underway !== undefined) return underway;
  const outcomes = new Set(parts.filter(part => !isUpToDate(part)).map(part => part.state));
  if (outcomes.has('partial')) return 'partial';
  if (outcomes.has('published')) return outcomes.size === 1 ? 'published' : 'partial';
  if (outcomes.has('failed')) return 'failed';
  return outcomes.size === 1 && outcomes.has('cancelled') ? 'cancelled' : 'blocked';
};

/** How far a channel release that is being sent has come, from its targets. */
export const sendingState = (targets: PartState['targets']): PublicationState => {
  const has = (...statuses: PartState['targets'][number]['status'][]) =>
    targets.some(target => statuses.includes(target.status));
  if (has('pending', 'queued')) return 'publishing';
  if (!has('succeeded')) return 'failed';
  return has('failed', 'skipped') ? 'partial' : 'published';
};
