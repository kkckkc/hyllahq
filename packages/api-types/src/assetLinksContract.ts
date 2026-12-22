import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { assetKindSchema, assetSchema } from './assetsContract';

const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);

export const assetRoleSchema = z.object({
  workspace: z.string(),
  code: codeSchema,
  label: z.string(),
  kinds: z.array(assetKindSchema).describe('The kinds of asset that may have the role'),
  single: z
    .boolean()
    .describe('A level has at most one link in the role, and a level without one inherits it'),
  demote_to: codeSchema
    .nullable()
    .describe('The role a link of a single role moves to when another asset takes its place'),
  alt_required: z
    .boolean()
    .describe(
      'Linked images need alt text in every locale of the channels to count towards completeness'
    ),
  sort_order: z.number().int(),
  created_at: z.string()
});

export type AssetRole = z.infer<typeof assetRoleSchema>;

/** A link as it is stored: an asset on a record in a role. */
export const assetLinkSchema = z.object({
  id: z.string(),
  entity_id: z.string().describe('The record the asset is linked on'),
  asset_id: z.string(),
  role: codeSchema,
  sort_order: z.number().int().describe('Orders the links of a record in a role'),
  created_at: z.string()
});

export type AssetLink = z.infer<typeof assetLinkSchema>;

/** A link as one record sees it, whether it is its own or inherited. */
export const entityAssetSchema = z.object({
  id: z.string().describe('The link'),
  entity_id: z.string().describe('The record the asset is linked on'),
  asset: assetSchema,
  role: codeSchema,
  sort_order: z.number().int(),
  alt: z
    .record(z.string(), z.string())
    .describe(
      'The alt text the image link itself has by locale; empty for other kinds and when unset. A ' +
        'locale without one uses `default_alt` of the asset'
    ),
  channels: z
    .array(z.string())
    .describe('The channels the link is limited to; empty when it goes to every channel'),
  depth: z.number().int().describe('How many levels up the link is; 0 for the record’s own'),
  inherited: z.boolean().describe('The link is on a record above'),
  hidden_here: z.boolean().describe('The record hides the link; it can be shown again'),
  hidden_above: z
    .boolean()
    .describe('A record above hides the link; it can only be shown again there'),
  effective: z
    .boolean()
    .describe(
      'The record has the asset: the link is not hidden and, in a role with one link per level, ' +
        'no link on a nearer level takes its place'
    ),
  allowed: z
    .boolean()
    .describe(
      'The entity type accepts the kind of asset in the role. A link from before the type stopped ' +
        'accepting it is kept, and works as before'
    )
});

export type EntityAsset = z.infer<typeof entityAssetSchema>;

export const assetUsageSchema = z.object({
  link_id: z.string(),
  entity_id: z.string(),
  entity_type_id: z.string().describe('The type of the record, to link to it'),
  title: z.string().describe('Display title of the record'),
  level: z.number().int().describe('0 for a model, 1 for its colours, and so on'),
  role: codeSchema
});

export type AssetUsage = z.infer<typeof assetUsageSchema>;

export const disallowedLinkSchema = assetUsageSchema.extend({
  asset_id: z.string(),
  asset_name: z.string(),
  kind: assetKindSchema
});

export type DisallowedLink = z.infer<typeof disallowedLinkSchema>;

export const fileMatchStatusSchema = z.enum([
  'ok',
  'unknown_record',
  'unknown_role',
  'no_role',
  'role_not_allowed',
  'role_kind_mismatch',
  'unsupported_type',
  'already_linked',
  'ambiguous',
  'forbidden'
]);

export const fileMatchSchema = z.object({
  name: z.string(),
  identifier: z.string().describe('The identifier read from the name'),
  entity_id: z.string().nullable(),
  entity_type_id: z.string().nullable().describe('The type of the record, which limits its roles'),
  title: z.string().nullable().describe('Display title of the record'),
  role: codeSchema.nullable(),
  order: z.number().int().describe('The number in the name, which orders the files of a role'),
  status: fileMatchStatusSchema
});

export type FileMatchResult = z.infer<typeof fileMatchSchema>;

export const MAX_MATCHED_FILES = 500;
export const MAX_BULK_LINKS = 200;

export const bulkLinkResultSchema = z.object({
  status: z.enum(['linked', 'already_linked', 'error']),
  message: z.string().nullable().describe('Why the link was not made')
});

export type BulkLinkResult = z.infer<typeof bulkLinkResultSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const roleParams = workspaceParam.extend({ role: codeSchema });
const entityParams = workspaceParam.extend({
  id: z.string().describe('The record')
});
const linkParams = entityParams.extend({
  link: z.string().describe('The link')
});
const ok = z.object({ ok: z.boolean() });

/**
 * Roles are configured by those who may edit the schema; assets are linked, ordered and hidden by
 * those who may edit the record.
 */
export const assetLinksContract = {
  assetBulkLinks: {
    preview: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/asset-links/preview',
        description:
          'Matches file names of the form `<identifier>[_<role>][-<n>].<ext>` to records and ' +
          'roles, without linking anything'
      })
      .input(
        workspaceParam.extend({
          system: z.string().min(1).describe('The identifier system the names use'),
          separator: z.string().min(1).max(3).default('_'),
          default_role: codeSchema.nullable().default(null).describe('For names without a role'),
          names: z.array(z.string().min(1).max(255)).min(1).max(MAX_MATCHED_FILES)
        })
      )
      .output(z.array(fileMatchSchema)),
    link: oc
      .meta(access({ capability: 'data.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/asset-links',
        description:
          'Links many assets on records, in the order given. One that cannot be linked is ' +
          'reported in its place and the rest are still made'
      })
      .input(
        workspaceParam.extend({
          items: z
            .array(z.object({ asset_id: z.string(), entity_id: z.string(), role: codeSchema }))
            .min(1)
            .max(MAX_BULK_LINKS)
        })
      )
      .output(z.array(bulkLinkResultSchema))
  },
  assetRoles: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/asset-roles' })
      .input(workspaceParam)
      .output(z.array(assetRoleSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/asset-roles',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label,
          kinds: z.array(assetKindSchema).min(1),
          single: z.boolean().default(false),
          demote_to: codeSchema.nullable().default(null),
          alt_required: z.boolean().default(false)
        })
      )
      .output(assetRoleSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/asset-roles/{role}',
        description:
          'Changes a role. A change that its links or the roles demoting to it do not fit is ' +
          'refused: removing a kind they use, or allowing only one link per level when a record ' +
          'has several or a role demotes to it'
      })
      .input(
        roleParams.extend({
          label: label.optional(),
          kinds: z.array(assetKindSchema).min(1).optional(),
          single: z.boolean().optional(),
          demote_to: codeSchema.nullable().optional(),
          alt_required: z.boolean().optional(),
          sort_order: z.number().int().optional()
        })
      )
      .output(assetRoleSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/asset-roles/{role}',
        description: 'Only a role without links can be deleted'
      })
      .input(roleParams)
      .output(ok)
  },
  entityAssets: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/assets',
        description:
          'The links of the record and of every record above it, each with whether it is hidden ' +
          'and whether the record has the asset. Own links come first, then those of each ' +
          'ancestor in turn, in the order they are shown. Alt text is limited to locales the caller can read on the record.'
      })
      .input(entityParams)
      .output(z.array(entityAssetSchema)),
    link: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/assets',
        successStatus: 201,
        description:
          'Links an asset on the record in a role, last in the role. In a role with one link per ' +
          'level the new link takes the place of the old one, which moves to the role’s ' +
          '`demote_to` or is unlinked. The same asset can be linked on any number of records'
      })
      .input(entityParams.extend({ asset_id: z.string(), role: codeSchema }))
      .output(assetLinkSchema),
    update: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}',
        description: 'Moves a link to another role, last in it'
      })
      .input(linkParams.extend({ role: codeSchema }))
      .output(assetLinkSchema),
    setAlt: oc
      .meta(access({ capability: 'data.edit', entity: ['id'], locale: 'locale' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}/alt/{locale}',
        description:
          'Sets the alt text of an image link, which is the record’s own, in a locale. ' +
          'Null or an empty text clears it, and the locale then uses the default ' +
          'alt text of the image, or else falls back along its fallback chain'
      })
      .input(
        linkParams.extend({
          locale: z.string(),
          text: z.string().max(1000).nullable()
        })
      )
      .output(ok),
    unlink: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}'
      })
      .input(linkParams)
      .output(ok),
    reorder: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entities/{id}/asset-order',
        description:
          'Orders the record’s own links in a role. `links` names every one of them, in the new order'
      })
      .input(entityParams.extend({ role: codeSchema, links: z.array(z.string()) }))
      .output(ok),
    hide: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}/hidden',
        description:
          'Hides a link of a record above, for this record and the records below it. ' +
          'A record cannot hide its own links; unlink them'
      })
      .input(linkParams)
      .output(ok),
    show: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/assets/{link}/hidden',
        description: 'Shows a link again that this record hid'
      })
      .input(linkParams)
      .output(ok)
  },
  disallowedAssetLinks: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entity-types/{id}/disallowed-asset-links',
        description:
          'The links of records of the type in a role, or of a kind of asset, that the type does ' +
          'not accept. They were made before it stopped accepting them, and are kept until they ' +
          'are moved or unlinked'
      })
      .input(
        workspaceParam.extend({
          id: z.string().describe('The entity type'),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(
        z.object({
          items: z.array(disallowedLinkSchema),
          total: z.number().int().describe('Every such link, also those that are not listed'),
          restricted: z
            .number()
            .int()
            .describe('Links of this page on records the user cannot see, which are not listed')
        })
      )
  },
  assetUsage: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/assets/{id}/usage',
        description: 'Where an asset is linked: the records, their levels and the roles'
      })
      .input(entityParams.describe('The asset'))
      .output(
        z.object({
          items: z.array(assetUsageSchema),
          restricted: z
            .number()
            .int()
            .describe('Links on records the user cannot see, which are not listed'),
          record_count: z
            .number()
            .int()
            .describe('How many records link the asset, those the user cannot see included')
        })
      )
  }
};
