import {
  type Access,
  authorize,
  authorizeSomewhere,
  type Capability,
  type Grant
} from '@hyllahq/api-types/permissions';
import type { ImportPayload, TransferKind } from '@hyllahq/api-types/transfersContract';
import { beyondOwner } from '../apiTokens/apiTokens';
import { type StoredGrant, toRunGrant } from './transferSupport';

/** The capability a run of the kind uses on the data, which controlling it therefore takes. */
export const runCapability = (kind: TransferKind): Capability =>
  kind === 'import' ? 'data.edit' : 'data.view';

/** What a run may reach: the data access of the caller who starts it, to be stored with it. */
export const reachAtStart = (access: Access, kind: TransferKind): StoredGrant[] => {
  const used: Capability[] = kind === 'import' ? ['data.view', 'data.edit'] : ['data.view'];
  if (access.isAdmin) return [{ capabilities: used }];
  return access.grants.flatMap(({ capabilities, scope }) => {
    const held = used.filter(capability => capabilities.includes(capability));
    if (held.length === 0) return [];
    const limits = scope && {
      ...(scope.catalogs && { catalogs: [...scope.catalogs] }),
      ...(scope.locales && { locales: [...scope.locales] }),
      ...(scope.attributeGroups && { attributeGroups: [...scope.attributeGroups] })
    };
    return [{ capabilities: held, ...(limits && { scope: limits }) }];
  });
};

/**
 * The reach of a stored run. A run stored without one counts as reaching all data, or all that
 * the token which started it was limited to.
 */
export const requiredReach = (
  payload: Partial<Pick<ImportPayload, 'reach' | 'token_grant'>>
): Grant[] =>
  payload.reach?.map(toRunGrant) ?? [
    { capabilities: ['data.view', 'data.edit'], scope: payload.token_grant?.scope }
  ];

/** Whether the caller holds the capability for everything in the reach of a run. */
export const coversRun = (
  access: Access,
  reach: readonly Grant[],
  capability: Capability
): boolean =>
  authorize(access, capability) ||
  (authorizeSomewhere(access, capability) &&
    reach.every(
      grant =>
        !grant.capabilities.includes(capability) ||
        beyondOwner({ capabilities: [capability], scope: grant.scope }, access).length === 0
    ));
