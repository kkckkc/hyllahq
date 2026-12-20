import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { assetSchema } from './assetsContract';

export const damSchema = z.object({
  code: z.string().describe('The full code of the connector, such as `example.dam`'),
  label: z.string(),
  preview: z.boolean().describe('Whether the preview endpoint has images')
});

export type Dam = z.infer<typeof damSchema>;

export const damAssetItemSchema = z.object({
  external_id: z.string(),
  name: z.string(),
  content_type: z.string(),
  size: z.number().int().describe('In bytes'),
  asset_id: z.string().nullable().describe('The asset linked to it already, if any')
});

export type DamAssetItem = z.infer<typeof damAssetItemSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const damParams = workspaceParam.extend({ connector: z.string() });

/**
 * The digital asset management systems that plugins connect. Their assets are linked rather than
 * copied; the preview of one is in `assetFilesContract`.
 */
export const damContract = {
  dams: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/dams' })
      .input(workspaceParam)
      .output(z.array(damSchema)),
    search: oc
      .meta(access({ capability: 'data.edit' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/dams/{connector}/assets' })
      .input(
        damParams.extend({
          q: z.string().max(200).optional().describe('What to search the DAM for'),
          cursor: z.string().optional().describe('From the page before')
        })
      )
      .output(z.object({ items: z.array(damAssetItemSchema), next_cursor: z.string().nullable() })),
    link: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/dams/{connector}/links',
        description:
          'Makes an asset that refers to one in the DAM. Its original stays in the DAM; its name, ' +
          'rights and file follow it. An asset linked to it already, or with the same file, is ' +
          'returned instead'
      })
      .input(damParams.extend({ external_id: z.string().min(1).max(500) }))
      .output(assetSchema.extend({ reused: z.boolean() }))
  }
};
