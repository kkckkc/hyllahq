import type {
  ReadinessIssue,
  ReadinessIssueCode,
  ReadinessSeverity
} from '@hyllahq/api-types/readinessContract';
import type { StoredIssue } from './readinessDatabase';

/** An issue as a row of `readiness_issue`. */
export const storedIssueColumns = (
  workspaceId: string,
  rootId: string,
  { channel, issue_key, entity_id, reads, issue }: StoredIssue
) => ({
  workspace_id: workspaceId,
  channel,
  root_id: rootId,
  issue_key,
  entity_id,
  severity: issue.severity,
  code: issue.code,
  attribute_id: issue.attribute_id,
  locale: issue.locale,
  fallback_locale: issue.fallback_locale,
  rejection_id: issue.rejection?.id ?? null,
  reads: JSON.stringify(reads),
  issue: JSON.stringify(issue)
});

/**
 * What tells issues of a kind apart, besides the attribute and locale: a path into the issue as it
 * is stored for each part.
 */
export const GROUPED_BY = [
  ['rule_id'],
  ['asset_rule_id'],
  ['asset_role'],
  ['asset_kind'],
  ['asset_status'],
  ['asset_required'],
  ['asset_found'],
  ['component_id'],
  ['rejection', 'field'],
  ['message']
] as const;

/** The issue of a row, with the severity and code it shows with to the user who asks. */
export const asStored = (row: Record<string, unknown>): Omit<ReadinessIssue, 'entity_ids'> => {
  const issue = JSON.parse(row['issue'] as string) as Omit<ReadinessIssue, 'entity_ids'>;
  const code = row['code'] as ReadinessIssueCode;
  return {
    ...issue,
    severity: row['severity'] as ReadinessSeverity,
    code,
    // Not to be told of to someone who cannot read the value there
    fallback_locale: code === 'fallback' ? issue.fallback_locale : null
  };
};
