import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

export const variantLevelSchema = z.object({
  axes: z
    .array(z.string())
    .describe('Attributes that tell siblings apart; set once, and unique among siblings'),
  attributes: z.array(z.string()).describe('Other attributes edited at this level')
});

export const variantDefinitionSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  family_id: z.string(),
  code: z.string(),
  label: z.string(),
  levels: z
    .array(variantLevelSchema)
    .describe('The first level describes the children of the root, the next their children'),
  created_at: z.string(),
  updated_at: z.string()
});

export const migrationProblemSchema = z.object({
  entity_id: z.string(),
  kind: z.enum(['level_removed', 'axis_missing', 'axis_collision', 'misplaced_value']),
  attribute_id: z.string().optional(),
  message: z.string()
});

export const migrationReportSchema = z.object({
  entity_count: z.number().describe('Entities in trees that use the definition'),
  problems: z.array(migrationProblemSchema),
  blocking: z
    .boolean()
    .describe(
      'True when the migration cannot be applied as asked; misplaced values can be discarded'
    )
});

const workspaceParam = z.object({ workspace: z.string() });
const familyParams = workspaceParam.extend({ family_id: z.string() });
const idParams = workspaceParam.extend({ id: z.string() });

const levelsInput = z.array(variantLevelSchema).min(1).max(8);
const codeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/)
  .max(64);

/** Anyone signed in can read; changes require an administrator. */
export const variantDefinitionsContract = {
  variantDefinitions: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/families/{family_id}/variant-definitions'
      })
      .input(familyParams)
      .output(z.array(variantDefinitionSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/families/{family_id}/variant-definitions',
        successStatus: 201
      })
      .input(
        familyParams.extend({
          code: codeSchema,
          label: z.string().min(1),
          levels: levelsInput
        })
      )
      .output(variantDefinitionSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/variant-definitions/{id}',
        description:
          'Changes the label, and the levels while no entity uses the definition. Use migrate for a tree that exists'
      })
      .input(
        idParams.extend({
          label: z.string().min(1).optional(),
          levels: levelsInput.optional()
        })
      )
      .output(variantDefinitionSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/variant-definitions/{id}'
      })
      .input(idParams)
      .output(z.object({ ok: z.literal(true) })),
    previewMigration: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/variant-definitions/{id}/preview-migration',
        description:
          'Reports what changing the levels would do to the existing trees. Writes nothing'
      })
      .input(idParams.extend({ levels: levelsInput }))
      .output(migrationReportSchema),
    applyMigration: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/variant-definitions/{id}/apply-migration',
        description:
          'Applies new levels to the existing trees in one transaction, or changes nothing when the preview is blocking'
      })
      .input(
        idParams.extend({
          levels: levelsInput,
          discard_misplaced_values: z
            .boolean()
            .default(false)
            .describe('Remove values stored at a level that no longer owns the attribute')
        })
      )
      .output(migrationReportSchema.extend({ applied: z.boolean() }))
  }
};

export type VariantDefinition = z.infer<typeof variantDefinitionSchema>;
export type MigrationReport = z.infer<typeof migrationReportSchema>;
