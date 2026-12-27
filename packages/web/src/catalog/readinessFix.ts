import type { ReadinessIssue } from '@hyllahq/api-types/readinessContract';

/**
 * Where the content tab opens: the catalog or channel and the locale to edit in, and the attribute
 * to show.
 */
export type ContentFocus = {
  catalog?: string;
  channel?: string;
  locale?: string;
  attribute?: string;
};

/** What can be done about an issue, from the record's readiness. */
export type FixAction =
  | { kind: 'content'; entityId: string; focus: ContentFocus }
  | { kind: 'assets'; entityId: string }
  | { kind: 'categories'; entityId: string }
  | { kind: 'channel' }
  | { kind: 'rule'; ruleId: string }
  | { kind: 'dismiss'; rejectionId: string };

const VALUE_CODES = new Set(['required', 'fallback', 'invalid', 'rule_warning']);

/**
 * Where an issue is fixed. A value or asset is fixed on the record that has the issue when there
 * is one, else on the record shown, from which the variants inherit. A rejection is fixed where
 * its field is, if it maps to an attribute, or in the channel's setup; it can also be dismissed. What
 * fails a check is fixed in the value it asks for, or in the rule.
 */
export const fixesOf = (
  issue: Pick<
    ReadinessIssue,
    'code' | 'attribute_id' | 'locale' | 'entity_ids' | 'rejection' | 'rule_id'
  >,
  channel: string,
  shownId: string
): FixAction[] => {
  const entityId = issue.entity_ids.length === 1 ? issue.entity_ids[0]! : shownId;
  const content = (attribute: string): FixAction => ({
    kind: 'content',
    entityId,
    focus: { channel, ...(issue.locale === null ? {} : { locale: issue.locale }), attribute }
  });
  if (VALUE_CODES.has(issue.code)) {
    return issue.attribute_id === null ? [] : [content(issue.attribute_id)];
  }
  if (issue.code === 'check') {
    return [
      ...(issue.attribute_id === null ? [] : [content(issue.attribute_id)]),
      ...(issue.rule_id === null ? [] : [{ kind: 'rule' as const, ruleId: issue.rule_id }])
    ];
  }
  if (issue.code === 'asset_rule' || issue.code === 'alt_text' || issue.code === 'asset') {
    return [{ kind: 'assets', entityId }];
  }
  if (issue.code === 'category') return [{ kind: 'categories', entityId }];
  if (issue.code === 'rejected' && issue.rejection !== null) {
    return [
      issue.attribute_id === null ? { kind: 'channel' } : content(issue.attribute_id),
      { kind: 'dismiss', rejectionId: issue.rejection.id }
    ];
  }
  return [];
};
