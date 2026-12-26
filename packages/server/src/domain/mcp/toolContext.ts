import { createRouterClient } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { attributesRouter } from '../attributes/attributesOrpc';
import { catalogsRouter } from '../catalogs/catalogsOrpc';
import { categoriesRouter } from '../categories/categoriesOrpc';
import { changeRequestsRouter } from '../changeRequests/changeRequestsOrpc';
import { channelsRouter } from '../channels/channelsOrpc';
import { entitiesRouter } from '../entities/entitiesOrpc';
import { localesRouter } from '../locales/localesOrpc';
import { recordsRouter } from '../records/recordsOrpc';
import { valuesRouter } from '../values/valuesOrpc';

/**
 * The procedures the tools call, as the caller of the MCP request. What the token may read and
 * propose is then decided as it is for the REST API.
 */
export const createToolContext = (
  db: DatabaseAdapter,
  event: AuthenticatedEvent,
  storage: FileStorage,
  workspace: string
) => {
  const context = { db, event };
  // Each client is a proxy, so its parts are picked by name
  const attributes = createRouterClient(attributesRouter, { context });
  const entities = createRouterClient(entitiesRouter, { context });
  const categories = createRouterClient(categoriesRouter, { context });
  return {
    workspace,
    attributes: attributes.attributes,
    entities: entities.entities,
    entityTypes: entities.entityTypes,
    families: entities.families,
    categoryTrees: categories.categoryTrees,
    categories: categories.categories,
    catalogs: createRouterClient(catalogsRouter, { context }).catalogs,
    locales: createRouterClient(localesRouter, { context }).locales,
    channels: createRouterClient(channelsRouter, { context: { ...context, storage } }).channels,
    records: createRouterClient(recordsRouter, { context }).records,
    values: createRouterClient(valuesRouter, { context }).values,
    changeRequests: createRouterClient(changeRequestsRouter, { context }).changeRequests
  };
};

export type ToolContext = ReturnType<typeof createToolContext>;

/** The attributes by id and by code; tools speak codes. */
export const attributeCodes = async ({ attributes, workspace }: ToolContext) => {
  const all = await attributes.list({ workspace });
  return {
    codeOf: new Map(all.map(attribute => [attribute.id, attribute.code])),
    idOf: new Map(all.map(attribute => [attribute.code, attribute.id]))
  };
};
