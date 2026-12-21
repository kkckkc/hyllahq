import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { archiveReasonSchema, entitySchema } from './entitiesContract';

export const ARCHIVE_NOTE_LENGTH = 500;
export const MAX_DELETE_AFTER_MONTHS = 120;

export const archiveTimingSchema = z.enum(['next', 'now']);
export type ArchiveTiming = z.infer<typeof archiveTimingSchema>;

const redirectUrl = z
  .url({ protocol: /^https?$/ })
  .max(2000)
  .describe('Where a web shop should send visitors of the product page');

const impactRelationSchema = z.object({
  id: z.string(),
  type_label: z.string(),
  entity_id: z.string().describe('The record at the other end'),
  entity_type_id: z.string(),
  title: z.string()
});

export const archiveImpactSchema = z.object({
  variants: z.number().int().describe('Records below this one, which are archived with it'),
  targets: z.array(
    z.object({
      channel_code: z.string(),
      channel_label: z.string(),
      target_id: z.string(),
      target_name: z.string(),
      enabled: z.boolean(),
      outcome: z
        .enum(['omitted_from_feed', 'unpublish', 'not_listed'])
        .describe('What the target gets: a feed without the record, unpublish rows, or nothing')
    })
  ),
  relations: z.array(impactRelationSchema),
  bundles: z
    .array(impactRelationSchema)
    .describe(
      'Bundles and kits that hold the record; they cannot be sent to a channel while it is archived'
    ),
  change_requests: z.number().int().describe('Open reviews, which archiving closes'),
  translations: z.number().int().describe('Values at a translation service, which are cancelled'),
  releases: z
    .array(z.object({ channel_code: z.string(), id: z.string(), name: z.string() }))
    .describe('Releases underway that hold the record; it is left out when they are sent')
});
export type ArchiveImpact = z.infer<typeof archiveImpactSchema>;

export const archivedFilters = ['all', 'deletable', 'pending'] as const;
export const archivedFilterSchema = z.enum(archivedFilters);
export type ArchivedFilter = z.infer<typeof archivedFilterSchema>;

export const archivedItemSchema = z.object({
  entity: entitySchema,
  title: z.string(),
  variants: z.number().int(),
  archived_at: z.string(),
  archived_by: z.string().nullable().describe('The name of who archived it'),
  reason: archiveReasonSchema.nullable(),
  note: z.string().nullable(),
  released: z.boolean().describe('Whether a channel may ever have received it'),
  pending_targets: z.array(z.string()).describe('Names of the targets that still hold it'),
  delisted_targets: z.number().int(),
  can_delete: z.boolean(),
  deletable_from: z
    .string()
    .nullable()
    .describe('When a released record may be deleted; null when it was never released')
});
export type ArchivedItem = z.infer<typeof archivedItemSchema>;

const policySchema = z.object({
  delete_after_months: z.number().int().min(0).max(MAX_DELETE_AFTER_MONTHS)
});

const workspaceParam = z.object({ workspace: z.string() });
const idParams = workspaceParam.extend({ id: z.string() });

export const archiveContract = {
  archive: {
    impact: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities/{id}/archive-impact' })
      .input(idParams)
      .output(archiveImpactSchema),
    archive: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/archive',
        description:
          'Archives a record, closes its open reviews and translations and takes it off channels. ' +
          '`next` waits for the next delivery to each target; `now` queues deliveries that only ' +
          'delist, and needs the permission to publish.'
      })
      .input(
        idParams.extend({
          when: archiveTimingSchema.default('next'),
          reason: archiveReasonSchema,
          note: z.string().trim().max(ARCHIVE_NOTE_LENGTH).optional(),
          redirect_url: redirectUrl.optional()
        })
      )
      .output(entitySchema),
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/archived-entities' })
      .input(
        workspaceParam.extend({
          entity_type_id: z.string().optional(),
          filter: archivedFilterSchema.default('all'),
          offset: z.coerce.number().int().min(0).default(0),
          limit: z.coerce.number().int().min(1).max(200).default(50)
        })
      )
      .output(
        z.object({
          items: z.array(archivedItemSchema),
          counts: z.object({ all: z.number(), deletable: z.number(), pending: z.number() }),
          delete_after_months: z.number().int()
        })
      ),
    getPolicy: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/archive-policy' })
      .input(workspaceParam)
      .output(policySchema),
    setPolicy: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'PUT', path: '/workspaces/{workspace}/archive-policy' })
      .input(workspaceParam.extend(policySchema.shape))
      .output(policySchema)
  }
};
