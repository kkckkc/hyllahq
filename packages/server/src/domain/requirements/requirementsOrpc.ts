import { markQualityStale } from '../quality/markStale';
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
  attributeIdsOf,
  groupIdsOf,
  loadAttributeSetModel,
  requireShownInFamilies
} from '../entities/attributeSets';
import {
  effectiveAssetRequirements,
  effectiveRequirements,
  validateAssetRequirements,
  validateRequirements,
  withoutInherited,
  withoutInheritedAssets
} from '../entities/familyRules';
import { requireNotFromPlugin, requireTypeNotFromPlugin } from '../entities/pluginTypes';
import { rolesOfType } from '../entities/typeAssetRoles';
import type { AssetRequirementKey, RequirementKey } from './db/requirementsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(requirementsContract).$context<Context>().use(enforceAccess);

const keysOf = (rows: { channel: string; attribute_id: string }[]): RequirementKey[] =>
  rows.map(({ channel, attribute_id }) => ({ channel, attribute_id }));

const assetKeysOf = (rows: AssetRequirementKey[]): AssetRequirementKey[] =>
  rows.map(({ channel, role_code, kind, min_count, blocking }) => ({
    channel,
    role_code,
    kind,
    min_count,
    blocking
  }));

/** Refuses a channel that does not exist, or assets that the type does not take in the role. */
const checkAssetRequirements = async (
  db: DatabaseAdapter,
  workspace: string,
  typeId: string,
  requirements: AssetRequirementKey[]
) => {
  const channels = new Set((await db.locales.listChannels(workspace)).map(c => c.code));
  const roles = await rolesOfType(db, workspace, typeId);
  const problems = validateAssetRequirements(requirements, channels, roles);
  if (problems.length > 0) throw new ORPCError('BAD_REQUEST', { message: problems.join('; ') });
};

/** The attributes of a type's base groups, or of a family's base and own groups. */
export const loadAttributeSet = async (
  db: DatabaseAdapter,
  workspace: string,
  familyId: string | null,
  typeId: string
) => {
  return attributeIdsOf(await loadAttributeSetModel(db, workspace), typeId, familyId);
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
    listForChannel: base.requirements.listForChannel.handler(async ({ input, context }) => {
      const { workspace, channel } = input;
      const { db } = context;
      await requireWorkspace(db, workspace);
      found(await db.locales.getChannel(workspace, channel), 'Channel not found');
      const [all, families, model] = await Promise.all([
        db.requirements.listRequirements(workspace),
        db.entities.listFamilies(workspace),
        loadAttributeSetModel(db, workspace)
      ]);
      const typeOf = new Map(families.map(family => [family.id, family.entity_type_id]));
      const rows = all
        .filter(row => row.channel === channel)
        .flatMap(({ owner_kind, owner_id, attribute_id }) => {
          const family_id = owner_kind === 'family' ? owner_id : null;
          const entity_type_id = family_id === null ? owner_id : typeOf.get(family_id);
          return entity_type_id === undefined ? [] : [{ attribute_id, entity_type_id, family_id }];
        });
      const byType = new Set(
        rows
          .filter(row => row.family_id === null)
          .map(row => `${row.entity_type_id}:${row.attribute_id}`)
      );
      return rows.filter(
        ({ attribute_id, entity_type_id, family_id }) =>
          // What the type requires as well is inherited from it
          (family_id === null || !byType.has(`${entity_type_id}:${attribute_id}`)) &&
          // Groups can shrink after requirements were set
          attributeIdsOf(model, entity_type_id, family_id).includes(attribute_id)
      );
    }),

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
      requireNotFromPlugin(type);
      await checkRequirements(
        context.db,
        input.workspace,
        input.requirements,
        await loadAttributeSet(context.db, input.workspace, null, type.id),
        { entity_type_id: type.id, family_id: null }
      );
      await requireShownInFamilies(
        context.db,
        input.workspace,
        type.id,
        input.requirements.map(requirement => requirement.attribute_id)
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
      await requireTypeNotFromPlugin(context.db, input.workspace, family.entity_type_id);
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

    listAssetsForEntityType: base.requirements.listAssetsForEntityType.handler(
      async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        found(
          await context.db.entities.getEntityType(input.workspace, input.id),
          'Entity type not found'
        );
        return assetKeysOf(
          (await context.db.requirements.listAssetRequirements(input.workspace)).filter(
            r => r.owner_kind === 'entity_type' && r.owner_id === input.id
          )
        );
      }
    ),

    setAssetsForEntityType: base.requirements.setAssetsForEntityType.handler(
      async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        const type = found(
          await context.db.entities.getEntityType(input.workspace, input.id),
          'Entity type not found'
        );
        requireNotFromPlugin(type);
        await checkAssetRequirements(context.db, input.workspace, type.id, input.requirements);
        await context.db.core.transaction(async tx => {
          await tx.requirements.setAssetRequirements(
            input.workspace,
            'entity_type',
            type.id,
            assetKeysOf(input.requirements)
          );
          await markReadinessStale(tx, input.workspace);
          await markQualityStale(tx, input.workspace);
        });
        return assetKeysOf(input.requirements);
      }
    ),

    listAssetsForFamily: base.requirements.listAssetsForFamily.handler(
      async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        found(await context.db.entities.getFamily(input.workspace, input.id), 'Family not found');
        return assetKeysOf(
          (await context.db.requirements.listAssetRequirements(input.workspace)).filter(
            r => r.owner_kind === 'family' && r.owner_id === input.id
          )
        );
      }
    ),

    setAssetsForFamily: base.requirements.setAssetsForFamily.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const family = found(
        await context.db.entities.getFamily(input.workspace, input.id),
        'Family not found'
      );
      await requireTypeNotFromPlugin(context.db, input.workspace, family.entity_type_id);
      const all = await context.db.requirements.listAssetRequirements(input.workspace);
      const own = withoutInheritedAssets(
        all.filter(r => r.owner_kind === 'entity_type' && r.owner_id === family.entity_type_id),
        input.requirements
      );
      await checkAssetRequirements(context.db, input.workspace, family.entity_type_id, own);
      await context.db.core.transaction(async tx => {
        await tx.requirements.setAssetRequirements(
          input.workspace,
          'family',
          family.id,
          assetKeysOf(own)
        );
        await markReadinessStale(tx, input.workspace);
        await markQualityStale(tx, input.workspace);
      });
      return assetKeysOf(own);
    }),

    effective: base.requirements.effective.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const family = found(
        await context.db.entities.getFamily(input.workspace, input.id),
        'Family not found'
      );
      const model = await loadAttributeSetModel(context.db, input.workspace);
      const attributeIds = attributeIdsOf(model, family.entity_type_id, family.id);
      const inSet = new Set(attributeIds);
      const all = await context.db.requirements.listRequirements(input.workspace);
      const requirements = effectiveRequirements(
        all.filter(r => r.owner_kind === 'entity_type' && r.owner_id === family.entity_type_id),
        all.filter(r => r.owner_kind === 'family' && r.owner_id === family.id)
      ).filter(r => inSet.has(r.attribute_id)); // groups can shrink after requirements were set
      const assets = await context.db.requirements.listAssetRequirements(input.workspace);
      return {
        family_id: family.id,
        group_ids: groupIdsOf(model, family.entity_type_id, family.id),
        attribute_ids: attributeIds,
        requirements,
        asset_requirements: effectiveAssetRequirements(
          assets.filter(
            r => r.owner_kind === 'entity_type' && r.owner_id === family.entity_type_id
          ),
          assets.filter(r => r.owner_kind === 'family' && r.owner_id === family.id)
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
