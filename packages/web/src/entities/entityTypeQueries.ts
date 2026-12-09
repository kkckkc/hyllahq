import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const entityTypesQuery = queryOptions({
  queryKey: ['entityTypes', WORKSPACE],
  queryFn: () => api.entityTypes.list({ workspace: WORKSPACE })
});

export const familiesQuery = (entityTypeId: string) =>
  queryOptions({
    queryKey: ['families', WORKSPACE, entityTypeId],
    queryFn: () => api.families.list({ workspace: WORKSPACE, entity_type_id: entityTypeId })
  });

export const channelsQuery = queryOptions({
  queryKey: ['channels', WORKSPACE],
  queryFn: () => api.channels.list({ workspace: WORKSPACE })
});

export const typeRequirementsQuery = (entityTypeId: string) =>
  queryOptions({
    queryKey: ['requirements', 'entityType', WORKSPACE, entityTypeId],
    queryFn: () => api.requirements.listForEntityType({ workspace: WORKSPACE, id: entityTypeId })
  });

export const familyRequirementsQuery = (familyId: string) =>
  queryOptions({
    queryKey: ['requirements', 'family', WORKSPACE, familyId],
    queryFn: () => api.requirements.listForFamily({ workspace: WORKSPACE, id: familyId })
  });

/** The attributes of a family and its requirements, including what the type requires. */
export const effectiveFamilyQuery = (familyId: string) =>
  queryOptions({
    queryKey: ['requirements', 'effective', WORKSPACE, familyId],
    queryFn: () => api.requirements.effective({ workspace: WORKSPACE, id: familyId })
  });

export const variantDefinitionsQuery = (familyId: string) =>
  queryOptions({
    queryKey: ['variantDefinitions', WORKSPACE, familyId],
    queryFn: () => api.variantDefinitions.list({ workspace: WORKSPACE, family_id: familyId })
  });
