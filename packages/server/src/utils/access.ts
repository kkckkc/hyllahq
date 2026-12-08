import type { Capability } from '@hyllahq/api-types/permissions';
import { ORPCError, os } from '@orpc/server';
import type { AuthenticatedEvent } from '../middleware/auth';

/**
 * Limits a workspace procedure to users whose roles there grant the capability. The workspace
 * access middleware has already resolved them from the path.
 */
export const requireCapability = (capability: Capability) =>
  os.$context<{ event: AuthenticatedEvent }>().middleware(({ context, next }) => {
    if (!context.event.context.capabilities?.has(capability)) {
      throw new ORPCError('FORBIDDEN', { message: 'You do not have access to do this' });
    }
    return next();
  });

export const requireSchemaEdit = requireCapability('schema.edit');
export const requireDataEdit = requireCapability('data.edit');
