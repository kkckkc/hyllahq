import type { AccessMeta, AccessSpec } from '@hyllahq/api-types/accessMeta';
import { authorize, authorizeSomewhere, isScopable } from '@hyllahq/api-types/permissions';
import { ORPCError, os } from '@orpc/server';
import type { DatabaseAdapter } from '../db/database';
import { requireDirectWrite } from '../domain/changePolicy/changePolicyService';
import { requireUnmerged } from '../domain/merges/mergedRecords';
import { groupsByAttribute, requireRecordRight } from '../domain/workspace/recordAccess';
import { type AuthenticatedEvent, isTokenCall } from '../middleware/auth';
import { createLogger } from './logger';

const logger = createLogger('access');

const forbidden = (message: string) => new ORPCError('FORBIDDEN', { message });

/**
 * Refuses the caller of a procedure unless its access rule lets them in, leaving out the checks
 * of the records it names. Returns whether the rule is about a capability, whose record checks
 * then follow. Shared with the handlers that serve contract routes outside oRPC.
 */
export const checkCaller = (
  event: AuthenticatedEvent,
  spec: AccessSpec | undefined,
  name: string
): spec is Exclude<AccessSpec, string> => {
  if (spec === undefined) {
    logger.error(`No access rule on ${name}; refusing it`);
    throw forbidden('You do not have access to do this');
  }
  if (spec === 'public') return false;

  const { user, access } = event.context;
  if (user === undefined) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in first' });
  // A token acts for its owner but only within what its grant allows, so it is never an
  // administrator and may not do what is meant for a person, such as managing the account
  const byToken = isTokenCall(event);
  if (spec === 'authenticated') return false;
  if (spec === 'session') {
    if (byToken) throw forbidden('Not available to API tokens');
    return false;
  }
  if (spec === 'supplier') {
    // Whether the person belongs to a supplier is found by the portal handlers, which only ever
    // read what is theirs
    if (byToken) throw forbidden('Not available to API tokens');
    return false;
  }
  if (spec === 'admin') {
    if (byToken) throw forbidden('Not available to API tokens');
    if (!user.is_admin) throw forbidden('Administrator access required');
    return false;
  }

  if (spec.session === true && byToken) throw forbidden('Not available to API tokens');
  const held =
    access !== undefined &&
    (isScopable(spec.capability)
      ? authorizeSomewhere(access, spec.capability)
      : authorize(access, spec.capability));
  if (!held) throw forbidden('You do not have access to do this');
  return true;
};

/**
 * Applied once to every router with `.use(enforceAccess)`, so access is denied unless the
 * procedure's contract says who may call it (see `AccessSpec`). The capability checks use what
 * the workspace access middleware resolved from the path. A grant limited to catalogs passes for
 * the capabilities it covers, and the records the procedure names are then checked one by one;
 * what a procedure lists or creates is left to its handler to limit. It runs before the input is
 * validated, so it must not trust the input.
 */
export const enforceAccess = os
  .$context<{ event: AuthenticatedEvent; db: DatabaseAdapter }>()
  .middleware(async ({ context, procedure, path, next }, input) => {
    const spec = ((procedure['~orpc'].meta ?? {}) as AccessMeta).access;
    if (!checkCaller(context.event, spec, path.join('.'))) return next();

    const { access } = context.event.context;
    const { capability, entity, locale: localeField, attribute: attributeField } = spec;
    // A user the change policy makes propose may not save, whatever their grant allows
    if (
      capability === 'data.edit' &&
      spec.proposes !== true &&
      access !== undefined &&
      access.proposals !== undefined
    ) {
      const values = (input ?? {}) as Record<string, unknown>;
      const named = attributeField === undefined ? undefined : values[attributeField];
      const workspace = values['workspace'];
      const groups =
        typeof named === 'string' && typeof workspace === 'string'
          ? ((await groupsByAttribute(context.db, workspace)).get(named) ?? [])
          : [];
      requireDirectWrite(access, groups);
    }
    // A write to a record that was merged away is refused with where it went
    if (entity !== undefined && access !== undefined && capability !== 'data.view') {
      const values = (input ?? {}) as Record<string, unknown>;
      const workspace = values['workspace'];
      for (const field of entity) {
        const id = values[field];
        if (typeof workspace === 'string' && typeof id === 'string') {
          await requireUnmerged(context.db, access, workspace, id);
        }
      }
    }
    if (entity !== undefined && access !== undefined && !authorize(access, capability)) {
      const values = (input ?? {}) as Record<string, unknown>;
      const workspace = values['workspace'];
      if (typeof workspace !== 'string') throw forbidden('You do not have access to do this');
      // The API says `*` for what a value is not scoped by; storage says `''`
      const scopeAt = (field: string | undefined) => {
        const named = field === undefined ? undefined : values[field];
        return typeof named === 'string' && named !== '*' ? named : '';
      };
      const isValue = localeField !== undefined && typeof values[localeField] === 'string';
      // The groups of the attribute, to hold a grant limited to attribute groups to it
      const attribute = attributeField === undefined ? undefined : values[attributeField];
      const attributeGroups =
        typeof attribute === 'string'
          ? ((await groupsByAttribute(context.db, workspace)).get(attribute) ?? [])
          : [];
      const value = {
        locale: scopeAt(localeField),
        catalog: scopeAt(spec.catalog),
        channel: scopeAt(spec.channel),
        attributeGroups
      };
      for (const field of entity) {
        const id = values[field];
        if (typeof id === 'string') {
          await requireRecordRight(
            context.db,
            access,
            workspace,
            id,
            capability,
            false,
            isValue ? value : undefined
          );
        }
      }
    }
    return next();
  });
