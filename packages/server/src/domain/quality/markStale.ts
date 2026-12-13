import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { EntitySelector } from './db/qualityDatabase';

/** Queues entities to be scored again; all of the workspace without a selector. */
export const markQualityStale = (
  db: DatabaseAdapter,
  workspaceId: string,
  selector: EntitySelector = {}
) => db.quality.markStale(workspaceId, selector, randomUUID(), new Date());
