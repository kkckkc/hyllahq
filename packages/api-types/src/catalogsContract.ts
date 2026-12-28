import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { entitySchema } from './entitiesContract';

export const catalogSchema = z.object({
  workspace: z.string(),
  code: z.string(),
  label: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const catalogParams = workspaceParam.extend({ catalog: z.string() });
const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);
const ok = z.object({ ok: z.boolean() });
const entityParams = workspaceParam.extend({ id: z.string() });

/**
 * Anyone with access to the workspace can read. Changing catalogs requires schema edit rights;
 * changing which catalogs a record is in requires data edit rights.
 */
export const assortmentModeSchema = z.enum(['inherit', 'include', 'exclude']);
export type AssortmentMode = z.infer<typeof assortmentModeSchema>;
export const assortmentSettingSchema = catalogSchema.extend({
  mode: assortmentModeSchema,
  inherited: z.boolean(),
  included: z.boolean(),
  editable: z.boolean()
});

export const catalogSizesSchema = z.object({
  records: z.number().int().describe('Records in the workspace that are not archived'),
  catalogs: z.array(
    z.object({
      catalog: z.string(),
      records: z.number().int().describe('Of those, records effectively in the catalog')
    })
  )
});

export const catalogsContract = {
  catalogs: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/catalogs' })
      .input(workspaceParam)
      .output(z.array(catalogSchema)),
    sizes: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/catalog-sizes',
        description:
          'How many records each catalog holds, products and variants alike, counting only what the caller can view'
      })
      .input(workspaceParam)
      .output(catalogSizesSchema),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/catalogs',
        successStatus: 201
      })
      .input(workspaceParam.extend({ code: codeSchema, label }))
      .output(catalogSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/catalogs/{catalog}',
        description: 'The code is fixed. Fields left out are kept'
      })
      .input(catalogParams.extend({ label: label.optional() }))
      .output(catalogSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/catalogs/{catalog}',
        description:
          'Returns 409 if the catalog is in use by a channel, category tree, record or member grant, including a channel assigned concurrently'
      })
      .input(catalogParams)
      .output(ok),
    entities: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/catalogs/{catalog}/entities',
        description: 'The records in the catalog'
      })
      .input(catalogParams)
      .output(z.array(entitySchema))
  },
  assortment: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/catalogs',
        description: 'The effective catalogs a record is in, including inheritance and rollup'
      })
      .input(entityParams)
      .output(z.array(catalogSchema)),
    settings: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities/{id}/catalog-assortment' })
      .input(entityParams)
      .output(z.array(assortmentSettingSchema)),
    set: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({ method: 'PUT', path: '/workspaces/{workspace}/entities/{id}/catalogs/{catalog}' })
      .input(entityParams.extend({ catalog: codeSchema, mode: assortmentModeSchema }))
      .output(ok),
    add: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/catalogs',
        description: 'Sets explicit inclusion in a catalog; repeating the setting changes nothing'
      })
      .input(entityParams.extend({ catalog_code: codeSchema }))
      .output(catalogSchema),
    remove: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/catalogs/{catalog}'
      })
      .input(entityParams.extend({ catalog: z.string() }))
      .output(ok)
  }
};

export type Catalog = z.infer<typeof catalogSchema>;
export type CatalogSizes = z.infer<typeof catalogSizesSchema>;
