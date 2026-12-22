import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { assetSchema } from './assetsContract';

const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );

export const RENDITION_FORMATS = ['webp', 'jpg', 'png'] as const;
export const renditionFormatSchema = z.enum(RENDITION_FORMATS);
export type RenditionFormat = z.infer<typeof renditionFormatSchema>;

/** inside keeps the proportions within the box; cover fills the box exactly, cropping the rest. */
export const RENDITION_FITS = ['inside', 'cover'] as const;
export const renditionFitSchema = z.enum(RENDITION_FITS);

export const DELIVERY_MODES = ['file', 'link'] as const;
export const deliveryModeSchema = z.enum(DELIVERY_MODES);
export type DeliveryMode = z.infer<typeof deliveryModeSchema>;

export const MAX_RENDITION_SIZE = 8000;

/** One image a channel takes of each image asset, such as WebP at 2000 px or JPG at 1200 × 1200. */
export const renditionSchema = z.object({
  code: codeSchema.describe('Names the rendition within the channel'),
  format: renditionFormatSchema,
  max_width: z.number().int().min(1).max(MAX_RENDITION_SIZE),
  max_height: z.number().int().min(1).max(MAX_RENDITION_SIZE),
  fit: renditionFitSchema,
  quality: z.number().int().min(1).max(100)
});

export type Rendition = z.infer<typeof renditionSchema>;

export const ASSET_RULE_TYPES = [
  'no_images',
  'min_count',
  'max_count',
  'white_background'
] as const;
export const assetRuleTypeSchema = z.enum(ASSET_RULE_TYPES);
export type AssetRuleType = z.infer<typeof assetRuleTypeSchema>;

/**
 * A check of the assets a record delivers to a channel. no_images: no image at any level;
 * min_count and max_count: how many assets there are in a role; white_background: the images in a
 * role have a white background.
 */
export const assetRuleSchema = z.object({
  id: z.string().min(1).max(64),
  type: assetRuleTypeSchema,
  role: codeSchema.nullable().describe('The role it applies to; null for every role'),
  count: z.number().int().min(0).nullable().describe('For min_count and max_count')
});

export type AssetRule = z.infer<typeof assetRuleSchema>;

export const channelAssetConfigSchema = z.object({
  channel: z.string(),
  renditions: z.array(renditionSchema).describe('The renditions of images, in order'),
  video: deliveryModeSchema.describe('Whether videos are sent as files or as links'),
  document: deliveryModeSchema.describe('Whether documents are sent as files or as links'),
  rules: z.array(assetRuleSchema),
  public_images: z
    .boolean()
    .default(false)
    .describe(
      'Whether the renditions of images have links anyone can open without signing in, such as for a shopping feed'
    )
});

export type ChannelAssetConfig = z.infer<typeof channelAssetConfigSchema>;

export const HELD_BACK_REASONS = [
  'not_in_channel',
  'hidden',
  'outranked',
  'rights_expired',
  'rendition_pending'
] as const;
export const heldBackReasonSchema = z.enum(HELD_BACK_REASONS);
export type HeldBackReason = z.infer<typeof heldBackReasonSchema>;

export const deliveredRenditionSchema = z.object({
  code: z.string(),
  format: renditionFormatSchema,
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  size: z.number().int().nullable(),
  ready: z.boolean().describe('The file is generated; otherwise a job is still to make it')
});

export const previewItemSchema = z.object({
  link_id: z.string(),
  entity_id: z.string(),
  asset: assetSchema,
  role: codeSchema,
  depth: z.number().int(),
  delivered: z.boolean(),
  reason: heldBackReasonSchema
    .nullable()
    .describe('Why a link is held back from the channel; null when it is delivered'),
  as: z
    .enum(['renditions', 'file', 'link'])
    .describe('Images go as renditions; videos and documents as a file or a link'),
  renditions: z.array(deliveredRenditionSchema),
  alt: z
    .string()
    .nullable()
    .describe(
      'The alt text in the locale, or the first fallback that has it. In each locale the text of ' +
        'the link comes before the default of the image'
    ),
  alt_locale: z.string().nullable().describe('The locale the alt text is from'),
  alt_source: z
    .enum(['link', 'asset'])
    .nullable()
    .describe('Whether the alt text is that of the link or the default of the image'),
  version_locale: z
    .string()
    .nullable()
    .describe('For a document: the locale of the language version delivered, if there is one'),
  caption_locale: z
    .string()
    .nullable()
    .describe('For a video: the locale of the caption delivered, if there is one')
});

export type PreviewItem = z.infer<typeof previewItemSchema>;

export const ruleResultSchema = z.object({
  rule: assetRuleSchema,
  passed: z.boolean(),
  message: z.string()
});

export type RuleResult = z.infer<typeof ruleResultSchema>;

export const assetPreviewSchema = z.object({
  items: z.array(previewItemSchema),
  rules: z.array(ruleResultSchema)
});

export type AssetPreview = z.infer<typeof assetPreviewSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const channelParams = workspaceParam.extend({ channel: z.string() });
const entityParams = workspaceParam.extend({ id: z.string().describe('The record') });
const ok = z.object({ ok: z.boolean() });

export const assetDeliveryContract = {
  channelAssets: {
    get: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/assets',
        description:
          'What the channel takes of assets: renditions of images, how videos and documents are sent, and the rules'
      })
      .input(channelParams)
      .output(channelAssetConfigSchema),
    put: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/channels/{channel}/assets',
        description:
          'Replaces the configuration. Changed renditions are generated again in the background, and ' +
          'records are rescored on the rules'
      })
      .input(channelParams.extend(channelAssetConfigSchema.omit({ channel: true }).shape))
      .output(channelAssetConfigSchema)
  },
  assetPreview: {
    get: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/assets/preview',
        description:
          'What a channel receives of the record’s assets in a locale: those delivered, with their ' +
          'renditions and the locale fallbacks used, those held back and why, and the result of the ' +
          'channel’s rules. The requested locale must be readable on the record, and alt text uses only readable locales.'
      })
      .input(
        entityParams.extend({
          channel: z.string(),
          locale: z.string().min(1)
        })
      )
      .output(assetPreviewSchema)
  },
  assetLinkChannels: {
    set: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}/channels',
        description:
          'Limits a link, which is the record’s own, to some channels. An empty list sends it to every channel'
      })
      .input(
        entityParams.extend({
          link: z.string(),
          channels: z.array(z.string()).max(200)
        })
      )
      .output(ok)
  }
};
