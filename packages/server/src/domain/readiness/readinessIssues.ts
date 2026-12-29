import { createHash } from 'node:crypto';
import {
  READINESS_ISSUE_CODES,
  type ReadinessIssue,
  type ReadinessStatus
} from '@hyllahq/api-types/readinessContract';
import type { IssueRead, StoredIssue } from './db/readinessDatabase';

/** An issue of one record, before the records that share it are merged. */
export type RecordIssue = Omit<ReadinessIssue, 'entity_ids'> & {
  entity_id: string;
  /** What has to be readable to be told of it, when that is more than the value it is about */
  reads?: readonly IssueRead[];
};

/** An issue with nothing set but what it is about. */
export const issueOf = (
  issue: Pick<RecordIssue, 'severity' | 'code' | 'entity_id'> & Partial<RecordIssue>
): RecordIssue => ({
  attribute_id: null,
  locale: null,
  fallback_locale: null,
  message: null,
  rule_id: null,
  rule_name: null,
  asset_link_id: null,
  asset_rule_id: null,
  asset_role: null,
  asset_kind: null,
  asset_status: null,
  asset_expires: null,
  asset_required: null,
  asset_found: null,
  rejection: null,
  component_id: null,
  component_title: null,
  ...issue
});

const keyOf = ({ entity_id: _, reads: __, rejection, ...rest }: RecordIssue) =>
  JSON.stringify([rest, rejection?.id ?? null]);

/**
 * An issue as it is kept for the report of a channel. The title of a component is left out, as not
 * everyone may read it.
 */
export const toStoredIssue = (channel: string, found: RecordIssue): StoredIssue => {
  const bare: RecordIssue = { ...found, component_title: null };
  const { entity_id, reads, ...issue } = bare;
  return {
    channel,
    issue_key: createHash('sha256').update(keyOf(bare)).digest('hex').slice(0, 32),
    entity_id,
    reads: reads ?? [[issue.attribute_id ?? '', issue.locale ?? '']],
    issue
  };
};

const codeRank = new Map<string, number>(READINESS_ISSUE_CODES.map((code, index) => [code, index]));

/**
 * One issue for what several records share, such as the same value missing on three variants,
 * with the records listed. Blocking issues come first, then by kind, attribute and locale.
 */
export const mergeIssues = (issues: readonly RecordIssue[]): ReadinessIssue[] => {
  const merged = new Map<string, ReadinessIssue>();
  for (const issue of issues) {
    const key = keyOf(issue);
    const { entity_id, reads: _, ...rest } = issue;
    const existing = merged.get(key);
    if (existing === undefined) merged.set(key, { ...rest, entity_ids: [entity_id] });
    else if (!existing.entity_ids.includes(entity_id)) existing.entity_ids.push(entity_id);
  }
  return [...merged.values()].toSorted(
    (a, b) =>
      Number(a.severity === 'warning') - Number(b.severity === 'warning') ||
      (codeRank.get(a.code) ?? 0) - (codeRank.get(b.code) ?? 0) ||
      (a.attribute_id ?? '').localeCompare(b.attribute_id ?? '') ||
      (a.locale ?? '').localeCompare(b.locale ?? '')
  );
};

/** Blocked when an issue blocks, warning when one warns, ready otherwise. */
export const statusOf = (issues: readonly Pick<ReadinessIssue, 'severity'>[]): ReadinessStatus =>
  issues.some(issue => issue.severity === 'blocking')
    ? 'blocked'
    : issues.length > 0
      ? 'warning'
      : 'ready';

/** Whether an issue counts for a locale of the channel; `''` stands for a channel without any. */
export const appliesToLocale = (issue: Pick<ReadinessIssue, 'locale'>, locale: string) =>
  locale === '' || issue.locale === null || issue.locale === locale;
