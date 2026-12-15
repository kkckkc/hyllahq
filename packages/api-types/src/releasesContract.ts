import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { bulkSelectionSchema } from './bulkActionsContract';

export const RELEASE_JOB_TYPE = 'release.capture';

export const releaseSchema = z.object({
  id: z.string(),
  channel: z.string(),
  name: z.string(),
  locale: z.string(),
  status: z.enum(['queued', 'capturing', 'ready', 'failed', 'cancelled']),
  created_by: z.string(),
  created_at: z.string(),
  captured_at: z.string().nullable(),
  selected_products: z.number().int().nullable(),
  excluded_products: z.number().int().nullable(),
  records: z.number().int().nullable(),
  error: z.string().nullable()
});
export type Release = z.infer<typeof releaseSchema>;

const channelParams = z.object({ workspace: z.string(), channel: z.string() });
const path = '/workspaces/{workspace}/channels/{channel}/releases';
const locale = z.string().max(35).describe('The locale of the values; empty for none');

export const releasesContract = {
  releases: {
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path,
        successStatus: 202,
        description:
          'Queues capture of an immutable channel export. Requires workspace-wide record access.'
      })
      .input(
        channelParams.extend({
          name: z.string().trim().min(1).max(100),
          locale,
          selection: bulkSelectionSchema
        })
      )
      .output(releaseSchema),
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path,
        description: 'Newest releases first. Requires workspace-wide record access.'
      })
      .input(
        channelParams.extend({
          locale: locale.optional(),
          status: z.literal('ready').optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().nonnegative().default(0)
        })
      )
      .output(z.array(releaseSchema)),
    get: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: `${path}/{id}`,
        description: 'Release metadata and capture status. Requires workspace-wide record access.'
      })
      .input(channelParams.extend({ id: z.string() }))
      .output(releaseSchema)
  }
};
