import type { ReadinessIssue } from '@hyllahq/api-types/readinessContract';
import { ownerOf, type RequirementOwner } from '../entities/channelRequirements';
import { RequirementOwnerLink } from '../entities/RequirementOwnerLink';
import { t } from '../i18n/i18n';
import { issueDetail } from './readinessIssueText';

/** What an issue means; for a missing value, where it is required, with a link there. */
export const IssueDetail = ({
  issue,
  channelLabel,
  owners,
  entityTypeId,
  familyId,
  className
}: {
  issue: ReadinessIssue;
  channelLabel: string;
  owners: readonly RequirementOwner[];
  entityTypeId: string;
  familyId: string | null;
  className?: string | undefined;
}) => {
  const owner =
    issue.code === 'required'
      ? ownerOf(owners, { entityTypeId, familyId }, issue.attribute_id)
      : undefined;
  if (!owner) return issueDetail(issue);
  return (
    <RequirementOwnerLink owner={owner} className={className}>
      {owner.family === null
        ? t('readiness.requiredByType', { channel: channelLabel, type: owner.entityType })
        : t('readiness.requiredByFamily', { channel: channelLabel, family: owner.family })}
    </RequirementOwnerLink>
  );
};
