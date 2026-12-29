import type {
  Catalog,
  CatalogCriterion,
  CatalogProblem
} from '@hyllahq/api-types/catalogsContract';
import { useQuery } from '@tanstack/react-query';
import { CriteriaProblemList } from '../categories/CriteriaProblems';
import { t } from '../i18n/i18n';
import { catalogProblemsQuery } from './catalogQueries';

/** Which conditions cannot be used, for each record type that has any. */
export const TypedProblems = ({
  criteria,
  problems,
  intro
}: {
  criteria: readonly CatalogCriterion[] | null;
  problems: readonly CatalogProblem[];
  intro: string;
}) =>
  (criteria ?? []).map(criterion => (
    <CriteriaProblemList
      key={criterion.entity_type_id}
      criteria={criterion}
      problems={problems.filter(one => one.entity_type_id === criterion.entity_type_id)}
      intro={intro}
    />
  ));

/** Why conditions of a catalog cannot be used, while the records of their type stay as they are. */
export const CatalogProblems = ({ catalog }: { catalog: Catalog }) => (
  <TypedProblems
    criteria={catalog.criteria}
    problems={useQuery(catalogProblemsQuery(catalog)).data ?? []}
    intro={t('catalogs.conditionsBroken')}
  />
);
