import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { entitySchema } from './entitiesContract';

const codeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    'Use lower case letters, digits and underscores, starting with a letter'
  );
const label = z.string().min(1).max(200);

const categoryTreeSchema = z.object({
  workspace: z.string(),
  code: codeSchema,
  label: z.string(),
  kind: z.enum(['master', 'channel']).describe('There is at most one master taxonomy'),
  catalog_code: z
    .string()
    .nullable()
    .describe(
      'The catalog the tree belongs to; null for the whole workspace and always for the master'
    ),
  created_at: z.string()
});

const categorySchema = z.object({
  id: z.string(),
  workspace: z.string(),
  tree_code: z.string(),
  parent_id: z.string().nullable().describe('Null for a root category'),
  code: codeSchema,
  label: z.string(),
  sort_order: z.number().int(),
  created_at: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const treeParams = workspaceParam.extend({ tree: codeSchema });
const categoryParams = workspaceParam.extend({
  id: z.string().describe('The category')
});
const entityParams = workspaceParam.extend({
  id: z.string().describe('The entity')
});
const ok = z.object({ ok: z.boolean() });

/** Anyone signed in can read; trees and categories need schema.edit, assigning to records needs data.edit. */
export const categoriesContract = {
  categoryTrees: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/category-trees' })
      .input(workspaceParam)
      .output(z.array(categoryTreeSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/category-trees',
        successStatus: 201
      })
      .input(
        workspaceParam.extend({
          code: codeSchema,
          label,
          kind: z.enum(['master', 'channel']).default('channel'),
          catalog_code: z.string().min(1).nullable().default(null)
        })
      )
      .output(categoryTreeSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/category-trees/{tree}'
      })
      .input(
        treeParams.extend({
          label: label.optional(),
          catalog_code: z.string().min(1).nullable().optional()
        })
      )
      .output(categoryTreeSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/category-trees/{tree}',
        description:
          'Only an empty tree that is not the master and that no channel uses can be deleted'
      })
      .input(treeParams)
      .output(ok)
  },
  categories: {
    list: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/category-trees/{tree}/categories',
        description: 'A flat list, ordered by sort order; clients build the tree from parent_id'
      })
      .input(treeParams)
      .output(z.array(categorySchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/category-trees/{tree}/categories',
        successStatus: 201
      })
      .input(
        treeParams.extend({
          code: codeSchema,
          label,
          parent_id: z.string().nullable().default(null),
          sort_order: z.number().int().default(0)
        })
      )
      .output(categorySchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/categories/{id}'
      })
      .input(
        categoryParams.extend({
          label: label.optional(),
          sort_order: z.number().int().optional()
        })
      )
      .output(categorySchema),
    move: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/categories/{id}/move',
        description: 'Moves a category, with its subtree, under another category of the same tree'
      })
      .input(categoryParams.extend({ parent_id: z.string().nullable() }))
      .output(categorySchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/categories/{id}',
        description: 'Only a category without children and without placed entities'
      })
      .input(categoryParams)
      .output(ok),
    entities: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/categories/{id}/entities'
      })
      .input(categoryParams)
      .output(z.array(entitySchema))
  },
  classification: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/categories'
      })
      .input(entityParams)
      .output(z.array(categorySchema)),
    add: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/categories',
        description: 'Places the entity in a category; it can be in many, in one or several trees'
      })
      .input(entityParams.extend({ category_id: z.string() }))
      .output(categorySchema),
    remove: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/categories/{category_id}'
      })
      .input(entityParams.extend({ category_id: z.string() }))
      .output(ok)
  }
};

export type CategoryTree = z.infer<typeof categoryTreeSchema>;
export type Category = z.infer<typeof categorySchema>;
