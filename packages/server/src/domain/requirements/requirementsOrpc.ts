import { requirementsContract } from '@hyllahq/api-types/requirementsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { checkScopeUse, toScope, type ScopeUser } from '../attributes/scopeRules';
import {
  effectiveAttributeIds,
  effectiveRequirements,
  validateRequirements,
  withoutInherited
} from '../entities/familyRules';
import type { RequirementKey } from './db/requirementsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(requirementsContract).$context<Context>();

const requireAdmin = base.middleware(({ context, next }) => {
  if (!context.event.context.user.is_admin) {
    throw new ORPCError('FORBIDDEN', { message: 'Administrator access required' });
  }
  return next();
});

const groupsOf = (links: { owner_id: string; group_id: string }[], ownerId: string) =>
  links.filter(l => l.owner_id === ownerId).map(l => l.group_id);

const keysOf = (rows: { channel: string; attribute_id: string }[]): RequirementKey[] =>
  rows.map(({ channel, attribute_id }) => ({ channel, attribute_id }));

/** The attributes of a type's base groups, or of a family's base and own groups. */
const loadAttributeSet = async (
  db: DatabaseAdapter,
  workspace: string,
  familyId: string | null,
  typeId: string
) => {
  const [typeLinks, familyLinks, memberships] = await Promise.all([
    db.entities.listEntityTypeGroups(workspace),
    db.entities.listFamilyGroups(workspace),
    db.attributes.listMemberships(workspace)
  ]);
  return effectiveAttributeIds(
    groupsOf(typeLinks, typeId),
    familyId === null ? [] : groupsOf(familyLinks, familyId),
    memberships
  );
};

/** Validates and returns warnings; entity type scoped attributes of another type are refused. */
const checkRequirements = async (
  db: DatabaseAdapter,
  workspace: string,
  requirements: RequirementKey[],
  allowed: string[],
  user: ScopeUser
) => {
  const channels = new Set((await db.locales.listChannels(workspace)).map(c => c.code));
  const problems = validateRequirements(requirements, new Set(allowed), channels);
  if (problems.length > 0) throw new ORPCError('BAD_REQUEST', { message: problems.join('; ') });

  const used = new Set(requirements.map(r => r.attribute_id));
  const warnings: string[] = [];
  for (const attribute of await db.attributes.listAttributes(workspace, true)) {
    if (!used.has(attribute.id)) continue;
    const { error, warning } = checkScopeUse(
      toScope(attribute),
      user,
      `Attribute '${attribute.code}'`
    );
    if (error) throw new ORPCError('BAD_REQUEST', { message: error });
    if (warning) warnings.push(warning);
  }
  return warnings;
};

const router = base.router({
  requirements: {
    listForEntityType: base.requirements.listForEntityType.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(
        await context.db.entities.getEntityType(input.workspace, input.id),
        'Entity type not found'
      );
      return keysOf(
        (await context.db.requirements.listRequirements(input.workspace)).filter(
          r => r.owner_kind === 'entity_type' && r.owner_id === input.id
        )
      );
    }),

    setForEntityType: base.requirements.setForEntityType
      .use(requireAdmin)
      .handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const type = found(
          await context.db.entities.getEntityType(input.workspace, input.id),
          'Entity type not found'
        );
        if (type.plugin !== null) {
          throw new ORPCError('FORBIDDEN', {
            message: `The entity type belongs to plugin '${type.plugin}' and cannot be changed`
          });
        }
        await checkRequirements(
          context.db,
          input.workspace,
          input.requirements,
          await loadAttributeSet(context.db, input.workspace, null, type.id),
          { entity_type_id: type.id, family_id: null }
        );
        await context.db.core.transaction(tx =>
          tx.requirements.setRequirements(
            input.workspace,
            'entity_type',
            type.id,
            keysOf(input.requirements)
          )
        );
        return keysOf(input.requirements);
      }),

    listForFamily: base.requirements.listForFamily.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getFamily(input.workspace, input.id), 'Family not found');
      return keysOf(
        (await context.db.requirements.listRequirements(input.workspace)).filter(
          r => r.owner_kind === 'family' && r.owner_id === input.id
        )
      );
    }),

    setForFamily: base.requirements.setForFamily
      .use(requireAdmin)
      .handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const family = found(
          await context.db.entities.getFamily(input.workspace, input.id),
          'Family not found'
        );
        const all = await context.db.requirements.listRequirements(input.workspace);
        const typeReqs = all.filter(
          r => r.owner_kind === 'entity_type' && r.owner_id === family.entity_type_id
        );
        // What the type already requires is inherited and not stored again
        const own = withoutInherited(typeReqs, input.requirements);
        await checkRequirements(
          context.db,
          input.workspace,
          own,
          await loadAttributeSet(context.db, input.workspace, family.id, family.entity_type_id),
          { entity_type_id: family.entity_type_id, family_id: family.id }
        );
        await context.db.core.transaction(tx =>
          tx.requirements.setRequirements(input.workspace, 'family', family.id, keysOf(own))
        );
        return keysOf(own);
      }),

    effective: base.requirements.effective.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const family = found(
        await context.db.entities.getFamily(input.workspace, input.id),
        'Family not found'
      );
      const attributeIds = await loadAttributeSet(
        context.db,
        input.workspace,
        family.id,
        family.entity_type_id
      );
      const inSet = new Set(attributeIds);
      const all = await context.db.requirements.listRequirements(input.workspace);
      const requirements = effectiveRequirements(
        all.filter(r => r.owner_kind === 'entity_type' && r.owner_id === family.entity_type_id),
        all.filter(r => r.owner_kind === 'family' && r.owner_id === family.id)
      ).filter(r => inSet.has(r.attribute_id)); // groups can shrink after requirements were set
      return { family_id: family.id, attribute_ids: attributeIds, requirements };
    })
  }
});

export const createRequirementsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
