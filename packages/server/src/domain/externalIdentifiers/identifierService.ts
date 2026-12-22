import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type ChangeSetHandle, recordChanges } from '../history/historyService';
import type { ExternalIdentifierDb } from './db/externalIdentifiersDatabase';
import { identifierChange } from './identifierHistory';

export type IdentifierContext = {
  workspaceId: string;
  actor: string;
  token?: string | null;
  source?: string;
  changeSet?: ChangeSetHandle;
};

/** Adds an identifier to a record, in the transaction `tx`. */
export const addIdentifier = async (
  tx: DatabaseAdapter,
  context: IdentifierContext,
  entityId: string,
  system: string,
  identifier: string
) => {
  const added: ExternalIdentifierDb = {
    workspace_id: context.workspaceId,
    system,
    id: identifier,
    entity_id: entityId,
    created_at: new Date()
  };
  try {
    await tx.externalIdentifiers.add(added);
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'unique') {
      throw new ORPCError('CONFLICT', {
        message: `Identifier is already in use in system ${system}`
      });
    }
    throw error;
  }
  await recordChanges(tx, context, [identifierChange(entityId, system, identifier, false)]);
  return added;
};

/** Removes an identifier from a record, in the transaction `tx`. */
export const removeIdentifier = async (
  tx: DatabaseAdapter,
  context: IdentifierContext,
  entityId: string,
  system: string,
  identifier: string
) => {
  const removed = await tx.externalIdentifiers.remove(
    context.workspaceId,
    entityId,
    system,
    identifier
  );
  if (!removed) throw new ORPCError('NOT_FOUND', { message: 'Identifier not found' });
  await recordChanges(tx, context, [identifierChange(entityId, system, identifier, true)]);
};
