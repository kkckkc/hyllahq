import type { ReadinessIssue } from '@hyllahq/api-types/readinessContract';
import { format, t } from '../i18n/i18n';
import { assetIssueTitle } from './assetIssueTitle';

/** What the records an issue is about are called to the user. */
export type IssueNames = {
  attribute: (id: string | null) => string;
  role: (code: string | null) => string;
  /** The name of the image that lacks alt text; undefined when it is not known */
  asset: (issue: ReadinessIssue) => string | undefined;
};

/** What is wrong, in a line. */
export const issueTitle = (issue: ReadinessIssue, names: IssueNames) => {
  const attribute = names.attribute(issue.attribute_id);
  switch (issue.code) {
    case 'required':
      return t('readiness.required', { attribute });
    case 'fallback':
      return t('readiness.fallback', { attribute, locale: issue.locale ?? '' });
    case 'invalid':
      return t('readiness.invalid', { attribute });
    case 'rule_warning':
      return t('readiness.ruleWarning', { attribute });
    case 'check':
      return issue.message ?? issue.rule_name ?? '';
    case 'asset_rule':
      return t('readiness.assetRule');
    case 'alt_text': {
      const name = names.asset(issue);
      return name === undefined
        ? t('readiness.altText', { locale: issue.locale ?? '' })
        : t('readiness.altTextOf', { name, locale: issue.locale ?? '' });
    }
    case 'asset':
      return assetIssueTitle(issue, names.role(issue.asset_role));
    case 'rejected':
      return issue.rejection?.field
        ? t('readiness.rejectedField', { field: issue.rejection.field })
        : t('readiness.rejected');
    case 'category':
      return t('readiness.category');
    case 'archived_component':
      return t('readiness.archivedComponent', {
        title: issue.component_title ?? t('readiness.archivedComponentUntitled')
      });
  }
};

/** What it means, or what the rule or channel says of it. */
export const issueDetail = (issue: ReadinessIssue) => {
  if (issue.code === 'required') return t('readiness.requiredDetail');
  if (issue.code === 'category') return t('readiness.categoryDetail');
  if (issue.code === 'check') return t('readiness.checkDetail', { rule: issue.rule_name ?? '' });
  if (issue.code === 'archived_component') return t('readiness.archivedComponentDetail');
  if (issue.code === 'fallback') {
    return t('readiness.fallbackDetail', { locale: issue.fallback_locale ?? '' });
  }
  if (issue.code === 'asset') {
    const isDocument = issue.asset_kind === 'document';
    if (issue.asset_expires === null) {
      return isDocument && issue.asset_required === 1
        ? t('readiness.documentMissingDetail')
        : t('readiness.assetMissingDetail');
    }
    const date = format().date(issue.asset_expires);
    if (issue.asset_status === 'expired') {
      return isDocument
        ? t('readiness.documentExpiredDetail', { date })
        : t('readiness.assetExpiredDetail', { date });
    }
    return isDocument
      ? t('readiness.documentExpiringDetail', { date })
      : t('readiness.assetExpiringDetail', { date });
  }
  if (issue.code === 'rejected' && issue.rejection) {
    const reported = t('readiness.reportedAt', {
      date: format().dateTime(issue.rejection.created_at)
    });
    return `${issue.message ?? ''} · ${reported}`;
  }
  return issue.message ?? '';
};

/** What found it. */
export const sourceText = (issue: ReadinessIssue) =>
  issue.code === 'rejected'
    ? t('readiness.sourceFeed')
    : issue.code === 'asset' && issue.asset_kind === 'document'
      ? t('readiness.sourceDocuments')
      : issue.code === 'asset_rule' || issue.code === 'alt_text' || issue.code === 'asset'
        ? t('readiness.sourceAssets')
        : issue.code === 'archived_component'
          ? t('readiness.sourceBundle')
          : issue.code === 'invalid' || issue.code === 'rule_warning' || issue.code === 'check'
            ? t('readiness.sourceRule')
            : t('readiness.sourceRequirement');
