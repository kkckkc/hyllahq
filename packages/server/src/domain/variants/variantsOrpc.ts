import { randomUUID } from 'node:crypto';
import {
  type VariantDefinition,
  variantDefinitionsContract
} from '@hyllahq/api-types/variantDefinitionsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { recordAudit, snapshot } from '../audit/auditService';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireFamilyNotFromPlugin } from '../entities/pluginTypes';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import type { VariantDefinitionDb } from './db/variantsDatabase';
import { applyMigration, previewMigration } from './variantMigration';
import { orVariantError, validateLevels } from './variantTree';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(variantDefinitionsContract).$context<Context>().use(enforceAccess);

const toDefinition = ({ workspace_id, ...definition }: VariantDefinitionDb): VariantDefinition => ({
  ...definition,
  workspace: workspace_id,
  created_at: definition.created_at.toISOString(),
  updated_at: definition.updated_at.toISOString()
});

const loadDefinition = async (db: DatabaseAdapter, workspace: string, id: string) =>
  found(await db.variants.getDefinition(workspace, id), 'Variant definition not found');

/** One that is about to change, so not of a plugin's entity type. */
const loadEditable = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const definition = await loadDefinition(db, workspace, id);
  await requireFamilyNotFromPlugin(db, workspace, definition.family_id);
  return definition;
};

const inUse = async (db: DatabaseAdapter, definition: VariantDefinitionDb) =>
  (
    await db.entities.listEntities(definition.workspace_id, {
      family_id: definition.family_id
    })
  ).some(entity => entity.variant_definition_id === definition.id);

const definitions = base.variantDefinitions;

const auditContext = (context: Context, workspaceId: string) =>
  auditContextOf(context.event, workspaceId);

const router = base.router({
  variantDefinitions: {
    list: definitions.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.variants.listDefinitions(input.workspace, input.family_id)).map(
        toDefinition
      );
    }),

    create: definitions.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      await requireFamilyNotFromPlugin(context.db, input.workspace, input.family_id);
      const now = new Date();
      const created: VariantDefinitionDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        family_id: input.family_id,
        code: input.code,
        label: input.label,
        levels: input.levels,
        created_at: now,
        updated_at: now
      };
      await orVariantError(
        orConflict(
          context.db.core.transaction(async tx => {
            await validateLevels(tx, input.workspace, input.family_id, input.levels);
            await tx.variants.createDefinition(created);
            await recordAudit(tx, auditContext(context, input.workspace), [
              {
                kind: 'variant_definition',
                targetId: created.id,
                label: created.code,
                action: 'create',
                new: snapshot(created)
              }
            ]);
          }),
          'Variant definition'
        )
      );
      return toDefinition(created);
    }),

    update: definitions.update.handler(async ({ input, context }) => {
      const current = await loadEditable(context.db, input.workspace, input.id);
      if (input.levels !== undefined && (await inUse(context.db, current))) {
        throw new ORPCError('CONFLICT', {
          message: 'Entities use the definition; preview and apply a migration instead'
        });
      }
      const updated: VariantDefinitionDb = {
        ...current,
        label: input.label ?? current.label,
        levels: input.levels ?? current.levels,
        updated_at: new Date()
      };
      await orVariantError(
        context.db.core.transaction(async tx => {
          if (input.levels !== undefined) {
            await validateLevels(tx, input.workspace, current.family_id, input.levels);
          }
          await tx.variants.updateDefinition(updated);
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'variant_definition',
              targetId: current.id,
              label: current.code,
              action: 'update',
              old: snapshot(current),
              new: snapshot(updated)
            }
          ]);
        })
      );
      return toDefinition(updated);
    }),

    delete: definitions.delete.handler(async ({ input, context }) => {
      const current = await loadEditable(context.db, input.workspace, input.id);
      try {
        await context.db.core.transaction(async tx => {
          await tx.variants.deleteDefinition(input.workspace, input.id);
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'variant_definition',
              targetId: current.id,
              label: current.code,
              action: 'delete',
              old: snapshot(current)
            }
          ]);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('CONFLICT', {
            message: 'Entities still use the definition'
          });
        }
        throw error;
      }
      return { ok: true as const };
    }),

    previewMigration: definitions.previewMigration.handler(async ({ input, context }) =>
      orVariantError(
        previewMigration(
          context.db,
          await loadDefinition(context.db, input.workspace, input.id),
          input.levels
        )
      )
    ),

    applyMigration: definitions.applyMigration.handler(async ({ input, context }) =>
      orVariantError(
        applyMigration(
          context.db,
          await loadEditable(context.db, input.workspace, input.id),
          input.levels,
          { discardMisplacedValues: input.discard_misplaced_values },
          context.event.context.user.id
        )
      )
    )
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as variantsRouter };

export const createVariantsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
