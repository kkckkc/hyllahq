import type { EventPage, EventTopic } from '@hyllahq/api-types/eventsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { buildEvents } from './changeEvents';
import { filterForAccess } from './eventAccess';

export type FeedRequest = {
  workspace: string;
  access: Access;
  /** The position to read after. */
  after: number;
  /** The most change sets to read. */
  limit: number;
  /** Only events of these topics; all when left out. */
  topics?: readonly EventTopic[];
};

/**
 * One page of the change feed. It holds whole change sets, and its position is the last change set
 * read even when none of its events were for the reader, so a reader that sees little never stalls.
 */
export const readEvents = async (db: DatabaseAdapter, request: FeedRequest): Promise<EventPage> => {
  const { workspace, access, after, limit, topics } = request;
  const head = await db.events.headSequence(workspace);
  const sets = await db.events.listChangeSetsAfter(workspace, after, limit);
  const wanted = buildEvents(sets).filter(
    built => topics === undefined || topics.includes(built.event.topic)
  );
  const events = await filterForAccess(db, access, workspace, wanted);
  const position = sets.at(-1)?.sequence ?? Math.max(after, 0);
  return {
    events,
    position,
    head: Math.max(head, position),
    has_more: position < head
  };
};
