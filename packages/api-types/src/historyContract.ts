import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { auditExportFormatSchema } from './auditContract';
import { z } from 'zod';

export const historyKindSchema = z.enum([
  'field',
  'value',
  'catalog',
  'relation',
  'category',
  'category_override',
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

export const historySummarySchema = historyChangeSchema
  .pick({ kind: true, target_key: true })
  .extend({ action: z.enum(['added', 'changed', 'removed']) });

export type HistorySummary = z.infer<typeof historySummarySchema>;

export const historyListItemSchema = historyVersionSchema.extend({
  summary: z
    .array(historySummarySchema)
    .describe('The first changes of the version that the caller may read, at most three')
});

export type HistoryListItem = z.infer<typeof historyListItemSchema>;

export const historyStateItemSchema = historyChangeSchema
  .pick({ kind: true, target_key: true })
  .extend({ value: z.unknown().describe('What the target held, in the form changes hold it') });

export type HistoryStateItem = z.infer<typeof historyStateItemSchema>;

export const historyReleaseSchema = z.object({
  id: z.string(),
  name: z.string(),
  channel: z.string(),
  locale: z.string().describe('Empty for none'),
  published_at: z.string(),
  version: z
    .number()
    .int()
    .nullable()
    .describe('The latest version of the record in the release; null when it is not known'),
  rollback: z.boolean()
});

export type HistoryRelease = z.infer<typeof historyReleaseSchema>;

export const historyLiveChannelSchema = z.object({
  channel: z.string(),
  label: z.string(),
  state: z
    .enum(['release', 'delivery', 'removed', 'none'])
    .describe(
      'What the channel holds: the record as a release sent it, or as a delivery of live data did; `removed` when it was taken off the channel and `none` when it never got there'
    ),
  release: historyReleaseSchema.pick({ id: true, name: true }).nullable(),
  version: z
    .number()
    .int()
    .nullable()
    .describe(
      'The version that is live; null when it is not known, as for deliveries from before it was stored, or nothing is live'
    )
});

export type HistoryLiveChannel = z.infer<typeof historyLiveChannelSchema>;

export const historySourceSchema = z
  .enum(['person', 'import', 'ai', 'rule'])
  .describe(
    'Where a change came from: a person; an import, connector or API token; an accepted AI proposal or machine translation; or a rule'
  );

export type HistorySource = z.infer<typeof historySourceSchema>;

const historyFilterSchema = z.object({
  source: historySourceSchema
    .optional()
    .describe('Only changes from here. One version can hold changes from several sources'),
  field: z
    .string()
    .optional()
    .describe(
      'Only changes to fields matching this text: the label or id of an attribute, the name of a record field, a catalog code or an identifier system'
    ),
  field_kinds: z
    .string()
    .optional()
    .describe(
      'With `field`: comma-separated kinds of change, or `field:` with the name of a record field, that match the text as well, for callers that show them under names of their own'
    )
});

export type HistoryFilter = z.infer<typeof historyFilterSchema>;

const entityParam = z.object({ workspace: z.string(), id: z.string() });

export const historyContract = {
  history: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history',
        description:
          'The versions of a record, newest first. Alt-text changes outside the caller’s locale access are excluded before counting versions and changes. With a filter, only versions with a matching change are listed, and only those changes are counted and summarized.'
      })
      .input(
        entityParam.extend(historyFilterSchema.shape).extend({
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(
        z.object({
          items: z.array(historyListItemSchema),
          total: z.number().int(),
          releases: z
            .array(historyReleaseSchema)
            .describe(
              'The releases holding the record or its variants that were published in the time these versions span, newest first. Empty with a filter, as a release is not a change, and without workspace-wide record access.'
            )
        })
      ),

    live: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history-live',
        description:
          'What each channel that exports the record or its variants holds of it. A channel whose delivery targets hold different releases or versions is listed once for each. Empty without workspace-wide record access.'
      })
      .input(entityParam)
      .output(z.object({ channels: z.array(historyLiveChannelSchema) })),

    get: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history/{sequence}',
        description:
          'What one version changed on the record, with alt text limited to readable locales. With a filter, only the matching changes.'
      })
      .input(
        entityParam
          .extend(historyFilterSchema.shape)
          .extend({ sequence: z.coerce.number().int().min(1) })
      )
      .output(
        z.object({
          version: historyVersionSchema,
          changes: z.array(historyChangeSchema)
        })
      ),

    state: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history/{sequence}/state',
        description:
          'What was set on the record itself as of a version, without inherited values. Values and alt text the caller cannot read are left out.'
      })
      .input(entityParam.extend({ sequence: z.coerce.number().int().min(1) }))
      .output(
        z.object({
          version: historyVersionSchema,
          complete: z
            .boolean()
            .describe(
              'False when history does not reach back to the creation of the record, so what never changed since is missing'
            ),
          items: z.array(historyStateItemSchema)
        })
      ),

    compare: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history-compare',
        description:
          'The net change between two versions: the value as of `from` against the value as of `to`, or against the record as it is now without `to`. Equal values are left out. Alt text is limited to readable locales. With a filter, only what a matching change between the versions was about.'
      })
      .input(
        entityParam.extend(historyFilterSchema.shape).extend({
          from: z.coerce.number().int().min(0),
          to: z.coerce.number().int().min(1).optional()
        })
      )
      .output(z.object({ changes: z.array(historyChangeSchema) })),

    export: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/history-export',
        description:
          'The changes of a record as a file, newest version first, with the filters of the list. Holds only what the caller can read; the names of other users are given to callers with members.manage.'
      })
      .input(
        entityParam.extend(historyFilterSchema.shape).extend({ format: auditExportFormatSchema })
      )
      .output(z.file()),

    restore: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/history/{sequence}/restore',
        description:
          'Returns the record, or only `target`, to its state as of the version. Writes a new version; earlier ones are kept.'
      })
      .input(
        entityParam.extend({
          sequence: z.coerce.number().int().min(1),
          target: historyChangeSchema
            .pick({ kind: true, target_key: true })
            .optional()
            .describe('The one thing to restore; everything else is left as it is')
        })
      )
      .output(
        z.object({
          sequence: z.number().int().nullable().describe('Null when nothing differed')
        })
      )
  }
};
