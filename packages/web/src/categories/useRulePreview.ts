import { useQuery } from '@tanstack/react-query';
import { attributesQuery } from '../attributes/attributeQueries';
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type RuleExceptions, rulePreviewQuery } from './categoryQueries';
import { criteriaOf, finishedRows, type RuleDraft } from './ruleDraft';

/** What the criteria match now, in words too, and how many records each row matches alone. */
export const useRulePreview = (draft: RuleDraft, exceptions?: RuleExceptions) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const criteria = criteriaOf(draft, attributes);
  const preview = useQuery(rulePreviewQuery(workspace, criteria, exceptions));
  const words = criteriaWords(criteria, useCriteriaNames(criteria));
  const counts = new Map(
    finishedRows(draft, attributes).flatMap(({ row }, index) => {
      const count = preview.data?.condition_counts[index];
      return count === undefined ? [] : [[row.key, count] as const];
    })
  );
  return { preview, words, counts };
};
