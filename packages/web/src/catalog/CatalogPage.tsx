import { useQuery } from '@tanstack/react-query';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { HomePage } from '../routes/HomePage';

/** The entities of one entity type. Still the outline of the main screen. */
export const CatalogPage = ({ entityTypeId }: { entityTypeId: string }) => {
  const entityTypes = useQuery(entityTypesQuery);
  const entityType = entityTypes.data?.find(type => type.id === entityTypeId);
  if (!entityType) return null;
  return <HomePage key={entityType.id} title={entityType.label} />;
};
