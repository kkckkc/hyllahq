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
  'category',
  'category_mapping',
  'rule',
  'glossary_term',
  'workspace_publication',
  'recurring_definition',
  'delivery_target',
  'live_delivery',
  'change_policy',
  'security'
]);

export const auditSecurityTypeSchema = z.enum([
  'login_succeeded',
  'login_failed',
  'login_locked',
  'refresh_token_reused',
  'user_created',
  'user_updated',
  'user_deactivated',
  'password_changed',
  'api_token_created',
  'api_token_revoked',
  'api_token_rejected',
  'api_token_new_location',
  'webhook_created',
  'webhook_deleted',
  'webhook_secret_rotated',
  'invite_created',
  'invite_revoked',
  'invite_accepted',
  'invite_declined',
  'password_reset_requested',
  'password_reset_completed',
  'identity_linked'
]);

export const auditActionSchema = z.enum(['create', 'update', 'delete', 'move', 'migrate', 'merge']);

export const auditEntrySchema = z.object({
  id: z.string(),
  sequence: z.number().int().nullable().describe('Null for security events'),
  ordinal: z.number().int().nullable().describe('Null for security events'),
  created_at: z.string(),
  actor: z.string().nullable(),
  token: z.string().nullable().describe('The API token the changes were made through'),
  job: z.string().nullable().describe('The job run that made the changes, such as an import'),
  source: z.string(),
  message: z.string().nullable(),
  target_kind: auditKindSchema,
  target_id: z.string(),
  target_label: z.string().nullable(),
  action: auditActionSchema.nullable().describe('Null for security events'),
  security_type: auditSecurityTypeSchema.nullable().describe('What a security event was'),
  client_ip: z.string().nullable().describe('The address a security event came from'),
  schema_version: z.number().int().nullable().describe('Counts the events of one schema target'),
  entity_id: z.string().nullable(),
  old_value: z.unknown(),
  new_value: z.unknown()
});

export type AuditEntry = z.infer<typeof auditEntrySchema>;

const workspaceParam = z.object({ workspace: z.string() });

/** Above this many entries the log is exported by a job. */
export const AUDIT_DIRECT_EXPORT_LIMIT = 5_000;

export const AUDIT_EXPORT_JOB_TYPE = 'audit.export';

export const auditExportFormatSchema = z.enum(['csv', 'jsonl']);
export type AuditExportFormat = z.infer<typeof auditExportFormatSchema>;

export const auditFilterSchema = z.object({
  q: z.string().optional().describe('Matches the label and id of the target'),
  kind: auditKindSchema.optional(),
  action: auditActionSchema.optional(),
  actor: z.string().optional().describe('User id'),
  target_id: z.string().optional(),
  entity_id: z.string().optional(),
  from: z.string().optional().describe('ISO timestamp, inclusive'),
  to: z.string().optional().describe('ISO timestamp, inclusive')
});
export type AuditFilterInput = z.infer<typeof auditFilterSchema>;

const exportParams = workspaceParam.extend(auditFilterSchema.shape).extend({
  format: auditExportFormatSchema
});

export const auditExportSchema = z.object({
  id: z.string(),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  done: z.number().int(),
  total: z.number().int().nullable(),
  file: z.object({ name: z.string(), size: z.number().int() }).nullable()
});
export type AuditExport = z.infer<typeof auditExportSchema>;

const runParams = workspaceParam.extend({ id: z.string() });
const view = access({ capability: 'audit.view' });

export const auditContract = {
  audit: {
    list: oc
      .meta(view)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/audit',
        description:
          'Changes to data and configuration and security events, newest first. Requires the audit.view capability.'
      })
      .input(
        workspaceParam.extend(auditFilterSchema.shape).extend({
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(
        z.object({
          items: z.array(auditEntrySchema),
          total: z.number().int(),
          retention_days: z
            .number()
            .int()
            .nullable()
            .describe('How long changes are kept; null when they are kept for good')
        })
      ),
    exportNow: oc
      .meta(view)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/audit/export',
        description: `The filtered log as a file. Refused above ${AUDIT_DIRECT_EXPORT_LIMIT} entries; start an export job instead.`
      })
      .input(exportParams)
      .output(z.file()),
    exports: {
      create: oc
        .meta(view)
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/audit/exports',
          description: 'Starts a job that writes the filtered log to a file'
        })
        .input(exportParams)
        .output(auditExportSchema),
      get: oc
        .meta(view)
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/audit/exports/{id}',
          description: 'An export job you started'
        })
        .input(runParams)
        .output(auditExportSchema),
      download: oc
        .meta(view)
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/audit/exports/{id}/file',
          description: 'The file of a finished export you started'
        })
        .input(runParams)
        .output(z.file())
    }
  }
};
