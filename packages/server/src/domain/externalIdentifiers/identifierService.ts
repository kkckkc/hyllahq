import { matchesIdentifierFormat } from '@hyllahq/api-types/identifierTypes';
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

/** An identifier the entity type of its record does not take. */
export class IdentifierTypeError extends Error {
  constructor(
    readonly code: 'identifier_type_not_allowed' | 'identifier_format',
    message: string
  ) {
    super(message);
  }
}

const FORMAT_PROBLEMS = {
  text: '',
  digits: 'can only have digits',
  gtin: 'must be a GTIN with a correct check digit'
};

/** Which identifier type of the entity type the system is; it stays until the transaction ends. */
export const requireIdentifierSystem = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  entityTypeId: string,
  system: string
) => {
  const type = await tx.entities.lockIdentifierType(workspaceId, entityTypeId, system);
  if (type !== null) return type;
  const entityType = await tx.entities.getEntityType(workspaceId, entityTypeId);
  const allowed = await tx.entities.listIdentifierTypes(workspaceId, entityTypeId);
  const name = entityType?.label ?? entityTypeId;
  throw new IdentifierTypeError(
    'identifier_type_not_allowed',
    `Records of type ${name} cannot have ${system} identifiers; ` +
      (allowed.length === 0
        ? 'the type has no identifier types'
        : `allowed: ${allowed.map(({ code }) => code).join(', ')}`)
  );
};

/** Refuses an identifier with an IdentifierTypeError unless the entity type takes it. */
export const requireIdentifierType = async (
  tx: DatabaseAdapter,
  workspaceId: string,
  entityTypeId: string,
  system: string,
  identifier: string
) => {
  const { format } = await requireIdentifierSystem(tx, workspaceId, entityTypeId, system);
  if (matchesIdentifierFormat(format, identifier)) return;
  throw new IdentifierTypeError(
    'identifier_format',
    `The ${system} identifier '${identifier}' ${FORMAT_PROBLEMS[format]}`
  );
};

/** Runs work whose IdentifierTypeError is the caller's mistake. */
export const orIdentifierProblem = async <T>(work: Promise<T>) => {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof IdentifierTypeError)) throw error;
    throw new ORPCError('BAD_REQUEST', { message: error.message });
  }
};

/** Adds an identifier to a record, in the transaction `tx`. */
export const addIdentifier = async (
  tx: DatabaseAdapter,
  context: IdentifierContext,
  entityId: string,
  system: string,
  identifier: string
) => {
  const entity = await tx.entities.getEntity(context.workspaceId, entityId);
  if (entity === null) throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
  await orIdentifierProblem(
    requireIdentifierType(tx, context.workspaceId, entity.entity_type_id, system, identifier)
  );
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
