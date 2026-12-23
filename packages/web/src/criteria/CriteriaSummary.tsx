import { type Criteria, criteriaWords } from './criteriaWords';
import { useCriteriaNames } from './useCriteriaNames';

/** Search criteria in words. */
export const CriteriaSummary = ({ criteria }: { criteria: Criteria }) => (
  <>{criteriaWords(criteria, useCriteriaNames(criteria)).join(' · ')}</>
);
