import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

export const auditKindSchema = z.enum([
  'attribute',
  'attribute_group',
  'entity_type',
  'family',
  'variant_definition',
  'entity',
  'value',
  'member',
  'role',
  'import_source',
  'channel',
  'locale',
  'catalog',
  'category_tree',
  'category'
]);

export const auditActionSchema = z.enum(['create', 'update', 'delete', 'move', 'migrate', 'merge']);

export const auditEntrySchema = z.object({
  sequence: z.number().int(),
  ordinal: z.number().int(),
  created_at: z.string(),
  actor: z.string().nullable(),
  token: z.string().nullable().describe('The API token the changes were made through'),
  job: z.string().nullable().describe('The job run that made the changes, such as an import'),
  source: z.string(),
  message: z.string().nullable(),
  target_kind: auditKindSchema,
  target_id: z.string(),
  target_label: z.string().nullable(),
  action: auditActionSchema,
  schema_version: z.number().int().nullable().describe('Counts the events of one schema target'),
  entity_id: z.string().nullable(),
  old_value: z.unknown(),
  new_value: z.unknown()
});

export type AuditEntry = z.infer<typeof auditEntrySchema>;

const workspaceParam = z.object({ workspace: z.string() });

export const auditContract = {
  audit: {
    list: oc
      .meta(access({ capability: 'audit.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/audit',
        description:
          'Changes to data and configuration, newest first. Requires the audit.view capability.'
      })
      .input(
        workspaceParam.extend({
          q: z.string().optional().describe('Matches the label and id of the target'),
          kind: auditKindSchema.optional(),
          action: auditActionSchema.optional(),
          actor: z.string().optional().describe('User id'),
          target_id: z.string().optional(),
          entity_id: z.string().optional(),
          from: z.string().optional().describe('ISO timestamp, inclusive'),
          to: z.string().optional().describe('ISO timestamp, inclusive'),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(auditEntrySchema), total: z.number().int() }))
  }
};
