import { type Access, authorizeSomewhere } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { requireDirectWrite } from '../changePolicy/changePolicyService';
import { requireRecordRight } from '../workspace/recordAccess';
import { requireWritableEntity } from './mergedRecords';

/** Holds a change that names records along with something else to the right to edit each, directly. */
export const requireDirectEdit = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  ids: Iterable<string>
) => {
  if (!authorizeSomewhere(access, 'data.edit')) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to do this' });
  }
  requireDirectWrite(access);
  for (const id of ids) {
    await requireWritableEntity(db, access, workspace, id);
    await requireRecordRight(db, access, workspace, id, 'data.edit', true);
  }
};
