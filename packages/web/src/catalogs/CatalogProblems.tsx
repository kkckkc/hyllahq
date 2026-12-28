import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import { useQuery } from '@tanstack/react-query';
import { CriteriaProblemList } from '../categories/CriteriaProblems';
import { t } from '../i18n/i18n';
import { catalogProblemsQuery } from './catalogQueries';

/** Why conditions of a catalog cannot be used, while the records of their type stay as they are. */
export const CatalogProblems = ({ catalog }: { catalog: Catalog }) => {
  const problems = useQuery(catalogProblemsQuery(catalog)).data ?? [];
  return (catalog.criteria ?? []).map(criterion => (
    <CriteriaProblemList
      key={criterion.entity_type_id}
      criteria={criterion}
      problems={problems.filter(one => one.entity_type_id === criterion.entity_type_id)}
      intro={t('catalogs.conditionsBroken')}
    />
  ));
};
