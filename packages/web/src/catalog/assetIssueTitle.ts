import type { ReadinessIssue } from '@hyllahq/api-types/readinessContract';
import { t } from '../i18n/i18n';

/** What an issue of the code `asset` says, with a count where more than one asset is required. */
export const assetIssueTitle = (
  issue: Pick<ReadinessIssue, 'asset_status' | 'asset_required' | 'asset_found'>,
  role: string
) => {
  if (issue.asset_status === 'expiring') return t('readiness.documentExpiring', { role });
  if ((issue.asset_required ?? 1) > 1) {
    return t('readiness.assetsMissing', {
      role,
      found: issue.asset_found ?? 0,
      required: issue.asset_required ?? 1
    });
  }
  return issue.asset_status === 'expired'
    ? t('readiness.documentExpired', { role })
    : t('readiness.documentMissing', { role });
};
