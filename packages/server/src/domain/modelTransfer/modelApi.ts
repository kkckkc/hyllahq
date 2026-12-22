import { createRouterClient } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { assetDeliveryRouter } from '../assets/assetDeliveryOrpc';
import { assetLinksRouter } from '../assets/assetLinksOrpc';
import { attributesRouter } from '../attributes/attributesOrpc';
import { catalogsRouter } from '../catalogs/catalogsOrpc';
import { categoriesRouter } from '../categories/categoriesOrpc';
import { createTaxonomiesRouter } from '../categories/taxonomiesOrpc';
import { channelsRouter } from '../channels/channelsOrpc';
import { entitiesRouter } from '../entities/entitiesOrpc';
import { importSourcesRouter } from '../importSources/importSourcesOrpc';
import { localesRouter } from '../locales/localesOrpc';
import { qualityRouter } from '../quality/qualityOrpc';
import { relationsRouter } from '../relations/relationsOrpc';
import { requirementsRouter } from '../requirements/requirementsOrpc';
import { rulesRouter } from '../rules/rulesOrpc';
import { variantsRouter } from '../variants/variantsOrpc';
import { rolesRouter } from '../workspace/rolesOrpc';

/**
 * The procedures of the API, called as the person importing. What an import changes is then
 * checked, logged and followed up as if it was done by hand.
 */
export const createModelApi = (
  db: DatabaseAdapter,
  event: AuthenticatedEvent,
  storage: FileStorage
) => {
  const context = { db, event };
  // Each client is a proxy, so its parts are picked by name
  const attributes = createRouterClient(attributesRouter, { context });
  const entities = createRouterClient(entitiesRouter, { context });
  const categories = createRouterClient(categoriesRouter, { context });
  return {
    attributes: attributes.attributes,
    attributeGroups: attributes.attributeGroups,
    entityTypes: entities.entityTypes,
    identifierTypes: entities.identifierTypes,
    families: entities.families,
    variantDefinitions: createRouterClient(variantsRouter, { context }).variantDefinitions,
    requirements: createRouterClient(requirementsRouter, { context }).requirements,
    catalogs: createRouterClient(catalogsRouter, { context }).catalogs,
    locales: createRouterClient(localesRouter, { context }).locales,
    channels: createRouterClient(channelsRouter, { context: { ...context, storage } }).channels,
    categoryTrees: categories.categoryTrees,
    categories: categories.categories,
    // Its size limit is for uploading taxonomies, which a model import does not do
    categoryMappings: createRouterClient(createTaxonomiesRouter(db, 0), { context })
      .categoryMappings,
    relationTypes: createRouterClient(relationsRouter, { context }).relationTypes,
    assetRoles: createRouterClient(assetLinksRouter, { context }).assetRoles,
    channelAssets: createRouterClient(assetDeliveryRouter, { context }).channelAssets,
    quality: createRouterClient(qualityRouter, { context: { ...context, spellChecker: '' } })
      .quality,
    importSources: createRouterClient(importSourcesRouter, { context }).importSources,
    roles: createRouterClient(rolesRouter, { context }).roles,
    rules: createRouterClient(rulesRouter, { context }).rules
  };
};

export type ModelApi = ReturnType<typeof createModelApi>;
