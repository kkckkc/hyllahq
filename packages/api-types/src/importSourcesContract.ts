import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import {
  columnMappingSchema,
  createRecordsSchema,
  matchSchema,
  sourceCodeSchema
} from './transfersContract';

export const importSourceSchema = z.object({
  id: z.string(),
  code: z.string().describe('Its values are written as source import:<code>'),
  name: z.string(),
  match: matchSchema,
  columns: z.array(columnMappingSchema),
  create: createRecordsSchema
    .nullable()
    .describe('Creates a record for a row whose identifier matches none; null reports it'),
  created_at: z.string(),
  updated_at: z.string()
});

const workspaceParam = z.object({ workspace: z.string() });
const sourceParams = workspaceParam.extend({ id: z.string() });
const name = z.string().trim().min(1).max(200);
const definition = {
  name,
  match: matchSchema,
  columns: z.array(columnMappingSchema).min(1).max(500),
  create: createRecordsSchema.nullable().default(null)
};

/**
 * Upstream systems whose files are imported with a saved mapping. Each writes its values as its
 * own source, so an import replaces only what that system set before.
 */
export const importSourcesContract = {
  importSources: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/import-sources' })
      .input(workspaceParam)
      .output(z.array(importSourceSchema)),
    get: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/import-sources/{id}'
      })
      .input(sourceParams)
      .output(importSourceSchema),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/import-sources',
        successStatus: 201
      })
      .input(workspaceParam.extend({ code: sourceCodeSchema, ...definition }))
      .output(importSourceSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/import-sources/{id}',
        description:
          'Replaces the name and mapping; the code is kept. Rows are applied again on the next ' +
          'import when the mapping changes'
      })
      .input(sourceParams.extend(definition))
      .output(importSourceSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/import-sources/{id}',
        description: 'Keeps the values it imported; forgets which rows it applied'
      })
      .input(sourceParams)
      .output(z.object({ ok: z.boolean() }))
  }
};

export type ImportSource = z.infer<typeof importSourceSchema>;
export type ImportSourceInput = z.input<typeof importSourceSchema>;
