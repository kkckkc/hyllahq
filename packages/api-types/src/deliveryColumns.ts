import { z } from 'zod';
import { templateLimitSchema } from './templateLimit';

const fieldSourceSchema = z.object({
  type: z.literal('field'),
  field: z.string().trim().min(1).max(100).describe('The name in the shaped export values')
});

const otherSources = [
  z.object({ type: z.literal('entity_id') }),
  z.object({ type: z.literal('level') }),
  z.object({ type: z.literal('category_id') }),
  z.object({ type: z.literal('category_path') }),
  z.object({ type: z.literal('text'), value: z.string().max(500) })
] as const;

/** Where a column of a delivery takes its value from. */
export const columnSourceSchema = z.discriminatedUnion('type', [
  fieldSourceSchema,
  ...otherSources
]);
export type ColumnSource = z.infer<typeof columnSourceSchema>;

/** What a file can hold of a link to a record or an asset. */
export const LINK_PARTS = ['id', 'name', 'identifier', 'url'] as const;
export type LinkPart = (typeof LINK_PARTS)[number];

/** What a column can hold of an asset of a record. */
export const ASSET_PARTS = ['url', 'name', 'alt', 'id'] as const;
export type AssetPart = (typeof ASSET_PARTS)[number];

const assetsSourceSchema = z
  .object({
    type: z.literal('assets'),
    role: z.string().trim().min(1).max(64).optional().describe('Only those in the asset role'),
    kind: z.enum(['image', 'video', 'document']).optional().describe('Only those of the kind'),
    first: z.boolean().optional().describe('Only the first of them, instead of a list'),
    part: z
      .enum(ASSET_PARTS)
      .optional()
      .describe(
        'The only part to send. Leave it out for all of it in JSON, and the URL, name or id in CSV'
      ),
    rendition: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .describe(
        'With the part `url`: the rendition to link to, instead of the first of the channel'
      )
  })
  .describe('For JSON and CSV: the assets of the record that the channel delivers');
export type AssetsSource = z.infer<typeof assetsSourceSchema>;

/** As `columnSourceSchema`, for a file, whose columns can take one part of a link. */
export const fileColumnSourceSchema = z.discriminatedUnion('type', [
  fieldSourceSchema.extend({
    part: z
      .enum(LINK_PARTS)
      .optional()
      .describe(
        'For JSON and CSV: the only part to send of a link to a record (`id`, `name` or `identifier`) or an asset (`id` or `url`). Leave it out for the whole link'
      )
  }),
  ...otherSources,
  assetsSourceSchema,
  z
    .object({
      type: z.literal('template'),
      template: z.string().trim().min(1).max(5000),
      limit: templateLimitSchema.optional()
    })
    .describe(
      'A text of several fields of the channel, in the syntax of its templates, such as `{brand} {name}[ - {color}]`. They are read by the names they have in `field`, in quotes for one that is not a plain word: `{"Item name"}`. A select inserts its label unless the channel maps it, a link the name of the record or the URL of the image'
    ),
  z
    .object({ type: z.literal('automatic') })
    .describe(
      'For formats with attribute names of their own: the field of the channel with the name of the column, or else what is filled in for the attribute, if anything'
    )
]);
