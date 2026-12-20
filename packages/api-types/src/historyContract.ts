import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

export const historyKindSchema = z.enum([
  'field',
  'value',
  'catalog',
  'relation',
  'category',
  'identifier',
  'asset',
  'asset_hidden',
  'asset_alt',
  'conflict'
]);

export type HistoryKind = z.infer<typeof historyKindSchema>;

export const historyChangeSchema = z.object({
  kind: historyKindSchema,
  target_key: z
    .string()
    .describe(
      'Identifies what changed, for example a field name or attribute|locale|catalog|channel|source'
    ),
  old_value: z.unknown().describe('Null when the target did not exist before'),
  new_value: z.unknown().describe('Null when the target no longer exists')
});

export type HistoryChange = z.infer<typeof historyChangeSchema>;

export const historyVersionSchema = z.object({
  sequence: z.number().int().describe('Per workspace, shared by all changes of one request'),
  created_at: z.string(),
  actor: z.string().nullable(),
  token: z.string().nullable().describe('The API token the changes were made through'),
  job: z.string().nullable().describe('The job run that made the changes, such as an import'),
  source: z.string(),
  message: z.string().nullable(),
  change_count: z.number().int(),
  merged_record: z
    .string()
    .nullable()
    .describe('The id of the merged-away record this version is from; null for the record itself'),
  restorable: z
    .boolean()
    .describe('False for versions from before the record had another merged into it')
});

export type HistoryVersion = z.infer<typeof historyVersionSchema>;

const entityParam = z.object({ workspace: z.string(), id: z.string() });

export const historyContract = {
  history: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history',
        description:
          'The versions of a record, newest first. Alt-text changes outside the caller’s locale access are excluded before counting versions and changes.'
      })
      .input(
        entityParam.extend({
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(
        z.object({
          items: z.array(historyVersionSchema),
          total: z.number().int()
        })
      ),

    get: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history/{sequence}',
        description:
          'What one version changed on the record, with alt text limited to readable locales.'
      })
      .input(entityParam.extend({ sequence: z.coerce.number().int().min(1) }))
      .output(
        z.object({
          version: historyVersionSchema,
          changes: z.array(historyChangeSchema)
        })
      ),

    compare: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history-compare',
        description:
          'The net change between two versions: the value before `from` against the value as of `to`. Equal values are left out. Alt text is limited to readable locales.'
      })
      .input(
        entityParam.extend({
          from: z.coerce.number().int().min(0),
          to: z.coerce.number().int().min(1)
        })
      )
      .output(z.object({ changes: z.array(historyChangeSchema) })),

    restore: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/history/{sequence}/restore',
        description:
          'Returns the record to its state as of the version. Writes a new version; earlier ones are kept.'
      })
      .input(entityParam.extend({ sequence: z.coerce.number().int().min(1) }))
      .output(
        z.object({
          sequence: z.number().int().nullable().describe('Null when nothing differed')
        })
      )
  }
};
