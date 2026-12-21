import { z } from 'zod';
import { entityAssetSchema } from './assetLinksContract';
import { channelCategorySchema } from './taxonomiesContract';
import { categorySchema } from './categoriesContract';
import { entityRelationSchema } from './relationsContract';

const entity = { entity_id: z.string() };
const relation = {
  ...entity,
  relation_id: z.string(),
  source_id: z.string(),
  target_id: z.string()
};
const link = { ...entity, link_id: z.string() };
const data = z.record(z.string(), z.union([z.number(), z.string(), z.boolean()]));
export const structuralChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('category.add'), ...entity, category_id: z.string() }),
  z.object({ kind: z.literal('category.remove'), ...entity, category_id: z.string() }),
  z.object({
    kind: z.literal('relation.create'),
    ...relation,
    relation_id: z.uuid(),
    type_code: z.string(),
    data,
    sort_order: z.number().int()
  }),
  z.object({
    kind: z.literal('relation.update'),
    ...relation,
    data: data.optional(),
    sort_order: z.number().int().optional()
  }),
  z.object({ kind: z.literal('relation.delete'), ...relation }),
  z.object({
    kind: z.literal('asset.link'),
    ...link,
    link_id: z.uuid(),
    asset_id: z.string(),
    role: z.string()
  }),
  z.object({ kind: z.literal('asset.move'), ...link, role: z.string() }),
  z.object({ kind: z.literal('asset.unlink'), ...link }),
  z.object({
    kind: z.literal('asset.order'),
    ...entity,
    role: z.string(),
    links: z.array(z.string())
  }),
  z.object({ kind: z.literal('asset.hide'), ...link, hidden: z.boolean() }),
  z.object({ kind: z.literal('asset.channels'), ...link, channels: z.array(z.string()) }),
  z.object({
    kind: z.literal('asset.alt'),
    ...link,
    locale: z.string(),
    text: z.string().max(1000).nullable()
  })
]);
export type StructuralChange = z.infer<typeof structuralChangeSchema>;

export const structuralDiffSchema = z.object({
  entity_id: z.string(),
  kind: z.enum(['category', 'relation', 'asset', 'asset_hidden', 'asset_alt']),
  target_key: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  label: z.string().optional(),
  record_title: z.string().optional(),
  source_title: z.string().optional(),
  target_title: z.string().optional()
});
export type StructuralDiff = z.infer<typeof structuralDiffSchema>;

export const structuralReviewSchema = z.object({
  changes: z.array(structuralChangeSchema),
  diffs: z.array(structuralDiffSchema),
  stale: z.boolean(),
  error: z.string().nullable()
});
export const structuralPreviewSchema = z.object({
  revision: z.string(),
  diffs: z.array(structuralDiffSchema),
  categories: z.array(categorySchema),
  channel_categories: z.array(channelCategorySchema),
  relations: z.array(entityRelationSchema),
  assets: z.array(entityAssetSchema)
});
export type StructuralPreview = z.infer<typeof structuralPreviewSchema>;
