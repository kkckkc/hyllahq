import { oc } from '@orpc/contract';
import { z } from 'zod';
import { entitySchema } from './entitiesContract';

const systemSchema = z
  .string()
  .min(1)
  .max(64)
  .describe('The other system, e.g. erp, gtin, supplier');
const identifierSchema = z.string().min(1).max(256).describe('The id in that system');

const externalIdentifierSchema = z.object({
  system: systemSchema,
  id: identifierSchema,
  created_at: z.string()
});

const entityParams = z.object({ workspace: z.string(), id: z.string().describe('The entity') });
const identifierParams = entityParams.extend({
  system: systemSchema,
  identifier: identifierSchema
});

/** Anyone signed in can read; changes require an administrator. */
export const externalIdentifiersContract = {
  externalIdentifiers: {
    list: oc
      .route({ method: 'GET', path: '/workspaces/{workspace}/entities/{id}/identifiers' })
      .input(entityParams)
      .output(z.array(externalIdentifierSchema)),
    add: oc
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/identifiers',
        description: 'An identifier is unique within its system, across all entities'
      })
      .input(entityParams.extend({ system: systemSchema, identifier: identifierSchema }))
      .output(externalIdentifierSchema),
    remove: oc
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/entities/{id}/identifiers/{system}/{identifier}'
      })
      .input(identifierParams)
      .output(z.object({ ok: z.boolean() })),
    lookup: oc
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/identifiers/{system}/{identifier}',
        description: 'The entity, at any variant level, that holds the identifier'
      })
      .input(
        z.object({ workspace: z.string(), system: systemSchema, identifier: identifierSchema })
      )
      .output(entitySchema)
  }
};

export type ExternalIdentifier = z.infer<typeof externalIdentifierSchema>;
