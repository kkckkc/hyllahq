import { useQuery } from '@tanstack/react-query';
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type RuleExceptions, rulePreviewQuery } from './categoryQueries';
import { finishedRows, type RuleDraft, ruleOf } from './ruleDraft';

/** What the rule matches now, the rule in words, and how many records each row matches alone. */
export const useRulePreview = (draft: RuleDraft, exceptions?: RuleExceptions) => {
  const workspace = useWorkspaceId();
  const rule = ruleOf(draft);
  const rows = finishedRows(draft);
  const preview = useQuery(
    rulePreviewQuery(
      workspace,
      rule,
      rows.map(one => one.criterion),
      exceptions
    )
  );
  const words = criteriaWords(rule, useCriteriaNames(rule));
  const counts = new Map(
    rows.flatMap(({ row }, index) => {
      const count = preview.data?.condition_counts[index];
      return count === undefined ? [] : [[row.key, count] as const];
    })
  );
  return { preview, words, counts };
};
