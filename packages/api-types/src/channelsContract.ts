import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

/** What a category tree is used for by a channel. More roles can be added later. */
export const CHANNEL_TREE_ROLES = ['navigation', 'classification'] as const;
export const channelTreeRoleSchema = z.enum(CHANNEL_TREE_ROLES);
export type ChannelTreeRole = z.infer<typeof channelTreeRoleSchema>;

export const channelTreeSchema = z.object({
  tree_code: z.string(),
  role: channelTreeRoleSchema.describe(
    'navigation is how the channel lets people browse; classification is the taxonomy it exports'
  )
});

export const channelSchema = z.object({
  workspace: z.string(),
  code: z.string(),
  label: z.string(),
  catalog_code: z.string().nullable().describe('The catalog the channel belongs to, if any'),
  locale_codes: z.array(z.string()),
  category_trees: z
    .array(channelTreeSchema)
    .describe('The category trees the channel uses; a tree can serve several channels'),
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
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/channels' })
      .input(workspaceParam)
      .output(z.array(channelSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label,
          catalog_code: z.string().min(1).nullable().default(null),
          locale_codes: z.array(z.string().min(1)).default([]),
          category_trees: z.array(channelTreeSchema).default([]),
          syndication_level: syndicationLevel.default(null)
        })
      )
      .output(channelSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/channels/{channel}',
        description:
          'The code is fixed. Fields left out are kept. A channel can only use category trees of its own catalog or of the workspace'
      })
      .input(
        channelParams.extend({
          label: label.optional(),
          catalog_code: z.string().min(1).nullable().optional(),
          locale_codes: z.array(z.string().min(1)).optional(),
          category_trees: z.array(channelTreeSchema).optional(),
          syndication_level: syndicationLevel.optional()
        })
      )
      .output(channelSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/channels/{channel}',
        description:
          'Only a channel that no requirement or value uses, and that is not the only channel of an asset link, can be deleted. Its category tree links go with it, and asset links limited to it and others keep the others'
      })
      .input(channelParams)
      .output(ok),
    export: oc
      .meta(access({ capability: 'data.view' }))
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
