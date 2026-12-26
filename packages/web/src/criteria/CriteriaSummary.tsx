import { type Criteria, criteriaWords } from './criteriaWords';
import { useCriteriaNames } from './useCriteriaNames';

/** Search criteria, or the conditions of a rule, in words. */
export const CriteriaSummary = ({
  criteria,
  withType = true
}: {
  criteria: Criteria;
  /** Whether it starts with the record type, which can be shown elsewhere */
  withType?: boolean;
}) => {
  const words = criteriaWords(criteria, useCriteriaNames(criteria));
  return <>{(withType ? words : words.slice(1)).join(' · ')}</>;
};
