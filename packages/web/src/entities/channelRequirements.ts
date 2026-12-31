import type { ChannelRequirement } from '@hyllahq/api-types/requirementsContract';
import { queryOptions, useQueries, useQuery } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { entityTypesQuery, familiesQuery } from './entityTypeQueries';

/** The entity type or family that requires something, and what it is called to the user. */
export type RequirementOwner = {
  entityTypeId: string;
  /** Null for the entity type, whose requirements hold for all its families */
  familyId: string | null;
  entityType: string;
  family: string | null;
  attributeIds: string[];
};

const channelRequirementsQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['requirements', 'channel', workspace, channel],
    queryFn: () => api.requirements.listForChannel({ workspace, channel })
  });

/** What requires the attribute of a record; undefined when nothing does any more. */
export const ownerOf = (
  owners: readonly RequirementOwner[],
  record: { entityTypeId: string; familyId: string | null },
  attributeId: string | null
) =>
  owners.find(
    owner =>
      attributeId !== null &&
      owner.entityTypeId === record.entityTypeId &&
      (owner.familyId === null || owner.familyId === record.familyId) &&
      owner.attributeIds.includes(attributeId)
  );

type Named = { id: string; label: string };

/** The requirements by what sets them: each entity type, then its families, as those are sorted. */
export const groupByOwner = (
  requirements: readonly ChannelRequirement[],
  entityTypes: readonly Named[],
  families: readonly Named[]
): RequirementOwner[] => {
  const of = (entityTypeId: string, familyId: string | null) =>
    requirements
      .filter(row => row.entity_type_id === entityTypeId && row.family_id === familyId)
      .map(row => row.attribute_id);
  return entityTypes
    .flatMap(type => [{ type, family: null }, ...families.map(family => ({ type, family }))])
    .map(({ type, family }) => ({
      entityTypeId: type.id,
      familyId: family?.id ?? null,
      entityType: type.label,
      family: family?.label ?? null,
      attributeIds: of(type.id, family?.id ?? null)
    }))
    .filter(owner => owner.attributeIds.length > 0);
};

/** Where the attributes that a channel requires are required. */
export const useRequirementOwners = (channel: string) => {
  const workspace = useWorkspaceId();
  const requirements = useQuery(channelRequirementsQuery(workspace, channel));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const rows = requirements.data ?? [];
  const withFamilies = [
    ...new Set(rows.filter(row => row.family_id !== null).map(row => row.entity_type_id))
  ];
  const families = useQueries({
    queries: withFamilies.map(id => familiesQuery(workspace, id))
  });
  return {
    error:
      requirements.error ?? entityTypes.error ?? families.find(query => query.error)?.error ?? null,
    loaded:
      requirements.data !== undefined &&
      entityTypes.data !== undefined &&
      families.every(query => query.data !== undefined),
    owners: groupByOwner(
      rows,
      entityTypes.data ?? [],
      families.flatMap(query => query.data ?? [])
    )
  };
};
