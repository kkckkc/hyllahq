import type { Condition, RecordFilter } from '@hyllahq/api-types/recordFilter';
import { useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { attributesOfType } from '../catalog/FacetPanel';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { channelsQuery } from '../channels/channelQueries';
import {
  entityTypesQuery,
  familiesQuery,
  identifierTypesQuery
} from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type ControlContext, fieldLabel } from './ConditionControls';
import type { ConditionField, FieldGroup, OwnScope } from './conditionRows';

/** What the conditions on the records of a type can be about, and what their controls need. */
export const useConditionFields = ({
  entityTypeId,
  filter: { match, conditions },
  without = [],
  variants = false,
  own
}: {
  /** '' while none is chosen */
  entityTypeId: string;
  /** The conditions that are finished */
  filter: RecordFilter;
  /** The fields that are not offered */
  without?: readonly ConditionField[];
  /** Whether the conditions are held against the variants */
  variants?: boolean;
  /** Where completeness and readiness are always read, if that cannot be chosen */
  own?: OwnScope | undefined;
}) => {
  const workspace = useWorkspaceId();
  const chosen = entityTypeId !== '';
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const families =
    useQuery({ ...familiesQuery(workspace, entityTypeId), enabled: chosen }).data ?? [];
  const identifiers =
    useQuery({ ...identifierTypesQuery(workspace, entityTypeId), enabled: chosen }).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const catalogs = useQuery(catalogsQuery(workspace)).data ?? [];
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const trees =
    useQuery({ ...categoryTreesQuery(workspace), enabled: !without.includes('category') }).data ??
    [];

  const type = types.find(candidate => candidate.id === entityTypeId);
  const categorized = type?.can_be_categorized === true && trees.length > 0;
  const available: Partial<Record<ConditionField, boolean>> = {
    family: families.length > 1,
    catalog: catalogs.length > 0,
    category: categorized,
    uncategorized: categorized,
    channel: channels.length > 0,
    identifier: identifiers.length > 0,
    completeness: channels.length > 0,
    readiness: channels.length > 0,
    outdated: locales.length > 0,
    signal: channels.length > 0
  };
  const offer = (...fields: Exclude<ConditionField, 'attribute'>[]) =>
    fields
      .filter(field => !without.includes(field) && (available[field] ?? true))
      .map(field => ({ field, label: fieldLabel(field) }));
  // The families asked for only narrow the attributes when every condition must match
  const familyIds =
    match === 'all'
      ? conditions.flatMap(one => (one.field === 'family' && one.op === 'any_of' ? one.values : []))
      : [];
  const groups: FieldGroup[] = [
    {
      label: t('conditions.groupProduct'),
      choices: offer(
        'status',
        'family',
        'catalog',
        'category',
        'uncategorized',
        'text',
        'channel',
        'identifier'
      )
    },
    {
      label: t('conditions.groupAttributes'),
      choices: (type ? attributesOfType(attributes, type, families, familyIds) : []).map(
        ({ id, label }) => ({ field: 'attribute' as const, attributeId: id, label })
      )
    },
    {
      label: t('conditions.groupReadiness'),
      choices: offer('completeness', 'readiness', 'outdated', 'signal')
    }
  ];
  return {
    attributes,
    groups,
    /** For the controls of a condition, given the other ones */
    contextOf: (others: readonly Condition[]): ControlContext => ({
      entityTypeId,
      families,
      // Values are found on records, which need not match what is asked of their variants
      facetFilter:
        match === 'all' && !variants && others.length > 0
          ? { record_filter: JSON.stringify({ match, conditions: others }) }
          : {},
      // Where any condition will do, a count that leaves its own out says nothing
      countValues: match === 'all' && !variants,
      placed: true,
      own
    })
  };
};
