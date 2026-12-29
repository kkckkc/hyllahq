import type { PublicationIssue } from '@hyllahq/api-types/releasesContract';
import { assetIssueTitle } from '../catalog/assetIssueTitle';
import { reasonLabel } from '../channels/DeliveryRejections';
import { t } from '../i18n/i18n';

/** Why a product or record is left out. */
export const issueReason = ({ reason }: PublicationIssue) => {
  switch (reason.kind) {
    case 'excluded':
      return t('channels.publicationExcluded');
    case 'ineligible':
      return t('channels.publicationIneligible');
    case 'outside_catalog':
      return t('channels.publicationOutsideCatalog');
    case 'outside_conditions':
      return t('channels.publicationOutsideConditions');
    case 'validation':
      return `${reason.rejection.field} · ${reasonLabel(reason.rejection.reason)}`;
    case 'readiness': {
      const issue = reason.issue;
      const attribute = issue.attribute_id ?? t('common.record');
      switch (issue.code) {
        case 'required':
          return t('readiness.required', { attribute });
        case 'fallback':
          return t('readiness.fallback', { attribute, locale: issue.locale ?? '' });
        case 'invalid':
          return issue.message ?? t('readiness.invalid', { attribute });
        case 'rule_warning':
          return issue.message ?? t('readiness.ruleWarning', { attribute });
        case 'check':
          return issue.message ?? issue.rule_name ?? '';
        case 'asset_rule':
          return issue.message ?? t('readiness.assetRule');
        case 'alt_text':
          return t('readiness.altText', { locale: issue.locale ?? '' });
        case 'asset':
          return assetIssueTitle(issue, issue.asset_role ?? '');
        case 'rejected':
          return issue.message ?? t('readiness.rejected');
        case 'category':
          return t('readiness.category');
        case 'archived_component':
          return t('readiness.archivedComponent', {
            title: issue.component_title ?? t('readiness.archivedComponentUntitled')
          });
      }
    }
  }
};
