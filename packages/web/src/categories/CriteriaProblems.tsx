import { useQuery } from '@tanstack/react-query';
import { conditionWords } from '../criteria/criteriaWords';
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
  const criteria = category?.criteria ?? nothing;
  const names = useCriteriaNames(criteria);
  const problems = category?.problems ?? [];
  if (problems.length === 0) return null;
  return (
    <div role="alert" className={styles.error}>
      <p>{t('categories.criteriaBroken')}</p>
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
