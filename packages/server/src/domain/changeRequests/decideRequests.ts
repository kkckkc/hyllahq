import type {
  ChangeDecisionFailure,
  ChangeDecisionResult
} from '@hyllahq/api-types/changeRequestsContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import {
  type Actor,
  approveRequest,
  rejectRequest,
  RequestConflictError
} from './changeRequestService';

const logger = createLogger('change-requests');

const reasonOf = (error: ORPCError<string, unknown>): ChangeDecisionFailure => {
  if (error instanceof RequestConflictError) return error.reason;
  if (error.code === 'NOT_FOUND') return 'not_found';
  if (error.code === 'FORBIDDEN') return 'not_allowed';
  return 'refused';
};

/**
 * Approves or rejects several requests with the rights of the actor. Each is decided in a
 * transaction of its own, so one that fails is reported and leaves the others be.
 */
export const decideRequests = async (
  db: DatabaseAdapter,
  actor: Actor,
  ids: readonly string[],
  decision: { decision: 'approve'; comment?: string } | { decision: 'reject'; comment: string }
): Promise<ChangeDecisionResult[]> => {
  const results: ChangeDecisionResult[] = [];
  for (const id of new Set(ids)) {
    try {
      if (decision.decision === 'approve') {
        await approveRequest(db, actor, id, {
          comment: decision.comment,
          overwrite_stale: false
        });
      } else {
        await rejectRequest(db, actor, id, decision.comment);
      }
      results.push({
        id,
        status: decision.decision === 'approve' ? 'approved' : 'rejected',
        reason: null,
        error: null
      });
    } catch (error) {
      const expected = error instanceof ORPCError && error.status < 500;
      if (!expected) logger.error('Could not decide a change request', error);
      results.push({
        id,
        status: 'failed',
        reason: expected ? reasonOf(error) : 'failed',
        error: expected ? error.message : 'The request could not be decided'
      });
    }
  }
  return results;
};
