import { markReadinessStale } from '../readiness/markStale';
import { refreshAllCompleteness } from '../completeness/completenessService';
import { requirementsContract } from '@hyllahq/api-types/requirementsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { checkScopeUse, toScope, type ScopeUser } from '../attributes/scopeRules';
import {
  effectiveAttributeIds,
  effectiveDocumentRequirements,
  effectiveRequirements,
  validateDocumentRequirements,
  validateRequirements,
  withoutInherited,
  withoutInheritedDocuments
} from '../entities/familyRules';
import { rolesOfType } from '../entities/typeAssetRoles';
import type { DocumentRequirementKey, RequirementKey } from './db/requirementsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(requirementsContract).$context<Context>().use(enforceAccess);

const groupsOf = (links: { owner_id: string; group_id: string }[], ownerId: string) =>
  links.filter(l => l.owner_id === ownerId).map(l => l.group_id);

const keysOf = (rows: { channel: string; attribute_id: string }[]): RequirementKey[] =>
  rows.map(({ channel, attribute_id }) => ({ channel, attribute_id }));

const documentKeysOf = (rows: DocumentRequirementKey[]): DocumentRequirementKey[] =>
  rows.map(({ channel, role_code }) => ({ channel, role_code }));

/** Refuses a channel or role that does not exist, or a role the type does not take documents in. */
const checkDocumentRequirements = async (
  db: DatabaseAdapter,
  workspace: string,
  typeId: string,
  requirements: DocumentRequirementKey[]
) => {
  const channels = new Set((await db.locales.listChannels(workspace)).map(c => c.code));
  const roles = new Set(
    (await rolesOfType(db, workspace, typeId))
      .filter(role => role.kinds.includes('document'))
      .map(role => role.code)
  );
  const problems = validateDocumentRequirements(requirements, channels, roles);
  if (problems.length > 0) throw new ORPCError('BAD_REQUEST', { message: problems.join('; ') });
};

/** The attributes of a type's base groups, or of a family's base and own groups. */
export const loadAttributeSet = async (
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

    setForEntityType: base.requirements.setForEntityType.handler(async ({ input, context }) => {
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
      await context.db.core.transaction(async tx => {
        await tx.requirements.setRequirements(
          input.workspace,
          'entity_type',
          type.id,
          keysOf(input.requirements)
        );
        await refreshAllCompleteness(tx, input.workspace);
      });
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

    setForFamily: base.requirements.setForFamily.handler(async ({ input, context }) => {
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
      await context.db.core.transaction(async tx => {
        await tx.requirements.setRequirements(input.workspace, 'family', family.id, keysOf(own));
        await refreshAllCompleteness(tx, input.workspace);
      });
      return keysOf(own);
    }),

    listDocumentsForEntityType: base.requirements.listDocumentsForEntityType.handler(
      async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        found(
          await context.db.entities.getEntityType(input.workspace, input.id),
          'Entity type not found'
        );
        return documentKeysOf(
          (await context.db.requirements.listDocumentRequirements(input.workspace)).filter(
            r => r.owner_kind === 'entity_type' && r.owner_id === input.id
          )
        );
      }
    ),

    setDocumentsForEntityType: base.requirements.setDocumentsForEntityType.handler(
      async ({ input, context }) => {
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
        await checkDocumentRequirements(context.db, input.workspace, type.id, input.requirements);
        await context.db.core.transaction(async tx => {
          await tx.requirements.setDocumentRequirements(
            input.workspace,
            'entity_type',
            type.id,
            documentKeysOf(input.requirements)
          );
          await markReadinessStale(tx, input.workspace);
        });
        return documentKeysOf(input.requirements);
      }
    ),

    listDocumentsForFamily: base.requirements.listDocumentsForFamily.handler(
      async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        found(await context.db.entities.getFamily(input.workspace, input.id), 'Family not found');
        return documentKeysOf(
          (await context.db.requirements.listDocumentRequirements(input.workspace)).filter(
            r => r.owner_kind === 'family' && r.owner_id === input.id
          )
        );
      }
    ),

    setDocumentsForFamily: base.requirements.setDocumentsForFamily.handler(
      async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const family = found(
          await context.db.entities.getFamily(input.workspace, input.id),
          'Family not found'
        );
        const all = await context.db.requirements.listDocumentRequirements(input.workspace);
        const own = withoutInheritedDocuments(
          all.filter(r => r.owner_kind === 'entity_type' && r.owner_id === family.entity_type_id),
          input.requirements
        );
        await checkDocumentRequirements(context.db, input.workspace, family.entity_type_id, own);
        await context.db.core.transaction(async tx => {
          await tx.requirements.setDocumentRequirements(
            input.workspace,
            'family',
            family.id,
            documentKeysOf(own)
          );
          await markReadinessStale(tx, input.workspace);
        });
        return documentKeysOf(own);
      }
    ),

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
      const documents = await context.db.requirements.listDocumentRequirements(input.workspace);
      return {
        family_id: family.id,
        attribute_ids: attributeIds,
        requirements,
        document_requirements: effectiveDocumentRequirements(
          documents.filter(
            r => r.owner_kind === 'entity_type' && r.owner_id === family.entity_type_id
          ),
          documents.filter(r => r.owner_kind === 'family' && r.owner_id === family.id)
        )
      };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as requirementsRouter };

export const createRequirementsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
