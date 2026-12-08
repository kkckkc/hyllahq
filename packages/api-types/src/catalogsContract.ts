import { oc } from '@orpc/contract';
import { z } from 'zod';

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

/** Anyone with access to the workspace can read; changes require schema edit rights. */
export const catalogsContract = {
  catalogs: {
    list: oc
      .route({ method: 'GET', path: '/workspaces/{workspace}/catalogs' })
      .input(workspaceParam)
      .output(z.array(catalogSchema)),
    create: oc
      .route({ method: 'POST', path: '/workspaces/{workspace}/catalogs', successStatus: 201 })
      .input(workspaceParam.extend({ code: codeSchema, label }))
      .output(catalogSchema),
    update: oc
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/catalogs/{catalog}',
        description: 'The code is fixed. Fields left out are kept'
      })
      .input(catalogParams.extend({ label: label.optional() }))
      .output(catalogSchema),
    delete: oc
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/catalogs/{catalog}',
        description: 'Only a catalog that no channel or category tree belongs to can be deleted'
      })
      .input(catalogParams)
      .output(ok)
  }
};

export type Catalog = z.infer<typeof catalogSchema>;
