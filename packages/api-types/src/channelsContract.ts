import { oc } from '@orpc/contract';
import { z } from 'zod';

export const channelSchema = z.object({
  workspace: z.string(),
  code: z.string(),
  label: z.string(),
  locale_codes: z.array(z.string()),
  syndication_level: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .describe('The variant level the channel syndicates; null means the root')
});

export const exportedEntitySchema = z.object({
  entity_id: z.string(),
  level: z.number().int().describe('The depth of the entity in its variant tree'),
  values: z.record(z.string(), z.unknown()).describe('Resolved values by attribute id')
});

const workspaceParam = z.object({ workspace: z.string() });
const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);
const syndicationLevel = z.number().int().nonnegative().nullable();
const ok = z.object({ ok: z.boolean() });
const channelParams = workspaceParam.extend({ channel: z.string() });

/** Anyone signed in can read; changes require an administrator. */
export const channelsContract = {
  channels: {
    list: oc
      .route({ method: 'GET', path: '/workspaces/{workspace}/channels' })
      .input(workspaceParam)
      .output(z.array(channelSchema)),
    create: oc
      .route({ method: 'POST', path: '/workspaces/{workspace}/channels', successStatus: 201 })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label,
          locale_codes: z.array(z.string().min(1)).default([]),
          syndication_level: syndicationLevel.default(null)
        })
      )
      .output(channelSchema),
    update: oc
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/channels/{channel}',
        description: 'The code is fixed. Fields left out are kept'
      })
      .input(
        channelParams.extend({
          label: label.optional(),
          locale_codes: z.array(z.string().min(1)).optional(),
          syndication_level: syndicationLevel.optional()
        })
      )
      .output(channelSchema),
    delete: oc
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/channels/{channel}',
        description:
          'Only a channel that no category tree, requirement or value uses can be deleted'
      })
      .input(channelParams)
      .output(ok),
    export: oc
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/export',
        description:
          'One entry per entity at the level the channel syndicates, with inherited values flattened in. A branch shorter than that level is exported at its last level'
      })
      .input(channelParams.extend({ locale: z.string().min(1).default('') }))
      .output(z.array(exportedEntitySchema))
  }
};

export type Channel = z.infer<typeof channelSchema>;
