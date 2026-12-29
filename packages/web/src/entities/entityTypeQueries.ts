import type { EntityType, Family } from '@hyllahq/api-types/entityTypesContract';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { inUserLanguage } from '../locales/modelNames';

export const entityTypesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['entityTypes', workspace],
    queryFn: () => api.entityTypes.list({ workspace }),
    select: inUserLanguage<EntityType>
  });

/** With how many records use each; refreshed with the entity types. */
export const identifierTypesQuery = (workspace: string, entityTypeId: string) =>
  queryOptions({
    queryKey: ['entityTypes', workspace, 'identifierTypes', entityTypeId],
    queryFn: () => api.identifierTypes.list({ workspace, entity_type_id: entityTypeId }),
    staleTime: 0
  });

export const familiesQuery = (workspace: string, entityTypeId: string) =>
  queryOptions({
    queryKey: ['families', workspace, entityTypeId],
    queryFn: () => api.families.list({ workspace, entity_type_id: entityTypeId }),
    select: inUserLanguage<Family>
  });

export const channelsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['channels', workspace],
    queryFn: () => api.channels.list({ workspace })
  });

export const typeRequirementsQuery = (workspace: string, entityTypeId: string) =>
  queryOptions({
    queryKey: ['requirements', 'entityType', workspace, entityTypeId],
    queryFn: () => api.requirements.listForEntityType({ workspace, id: entityTypeId })
  });

export const familyRequirementsQuery = (workspace: string, familyId: string) =>
  queryOptions({
    queryKey: ['requirements', 'family', workspace, familyId],
    queryFn: () => api.requirements.listForFamily({ workspace, id: familyId })
  });

export const typeAssetRequirementsQuery = (workspace: string, entityTypeId: string) =>
  queryOptions({
    queryKey: ['requirements', 'assets', 'entityType', workspace, entityTypeId],
    queryFn: () => api.requirements.listAssetsForEntityType({ workspace, id: entityTypeId })
  });

export const familyAssetRequirementsQuery = (workspace: string, familyId: string) =>
  queryOptions({
    queryKey: ['requirements', 'assets', 'family', workspace, familyId],
    queryFn: () => api.requirements.listAssetsForFamily({ workspace, id: familyId })
  });

/** The attributes of a family and its requirements, including what the type requires. */
export const effectiveFamilyQuery = (workspace: string, familyId: string) =>
  queryOptions({
    queryKey: ['requirements', 'effective', workspace, familyId],
    queryFn: () => api.requirements.effective({ workspace, id: familyId })
  });

export const variantDefinitionsQuery = (workspace: string, familyId: string) =>
  queryOptions({
    queryKey: ['variantDefinitions', workspace, familyId],
    queryFn: () => api.variantDefinitions.list({ workspace, family_id: familyId })
  });

export const DISALLOWED_LINKS_PAGE = 50;

/** The asset links of records of the type that it does not accept, a page at a time. */
export const disallowedLinksQuery = (workspace: string, entityTypeId: string, offset: number) =>
  queryOptions({
    queryKey: ['disallowedLinks', workspace, entityTypeId, offset],
    queryFn: () =>
      api.disallowedAssetLinks.list({
        workspace,
        id: entityTypeId,
        limit: DISALLOWED_LINKS_PAGE,
        offset
      })
  });
