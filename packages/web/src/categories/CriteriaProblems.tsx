import { useQuery } from '@tanstack/react-query';
import type { FilterProblem } from '@hyllahq/api-types/categoriesContract';
import { type Criteria, conditionWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categoryQuery } from './categoryQueries';
import styles from './CategoryTreesPage.module.css';

const nothing = {
  entity_type_id: '',
  record_filter: { match: 'all' as const, conditions: [] }
};

/** Why the criteria of a smart category cannot be used, while its records stay as they are. */
export const CriteriaProblems = ({ categoryId }: { categoryId: string }) => {
  const category = useQuery(categoryQuery(useWorkspaceId(), categoryId)).data;
  return (
    <CriteriaProblemList
      criteria={category?.criteria ?? nothing}
      problems={category?.problems ?? []}
      intro={t('categories.criteriaBroken')}
    />
  );
};

/** The conditions that cannot be used, in words, and why. */
export const CriteriaProblemList = ({
  criteria,
  problems,
  intro
}: {
  criteria: Criteria;
  problems: readonly FilterProblem[];
  intro: string;
}) => {
  const names = useCriteriaNames(criteria);
  if (problems.length === 0) return null;
  return (
    <div role="alert" className={styles.error}>
      <p>{intro}</p>
      <ul>
        {problems.map(({ condition: index, kind }) => {
          const condition = criteria.record_filter.conditions[index];
          const words = condition ? conditionWords(condition, names) : '';
          return (
            <li key={index}>
              {kind === 'missing'
                ? t('categories.conditionMissing', { condition: words })
                : t('categories.conditionUnsupported', { condition: words })}
            </li>
          );
        })}
      </ul>
    </div>
  );
};
