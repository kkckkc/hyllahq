import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { useCan } from '../auth/workspaceAccess';
import { SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const SettingsLayout = () => {
  const workspace = useWorkspaceId();
  const { data: user } = useQuery(currentUserQuery);
  const canManageMembers = useCan('members.manage');
  const canViewAudit = useCan('audit.view');

  return (
    <SecondaryLayout label="Settings">
      <Link to="/$workspace/settings/locales" params={{ workspace }} className={secondaryLinkClass}>
        Languages
      </Link>
      {canManageMembers && (
        <Link
          to="/$workspace/settings/members"
          params={{ workspace }}
          className={secondaryLinkClass}
        >
          Members &amp; roles
        </Link>
      )}
      {canManageMembers && (
        <Link
          to="/$workspace/settings/service-accounts"
          params={{ workspace }}
          className={secondaryLinkClass}
        >
          Service accounts
        </Link>
      )}
      {user?.can_manage_users && (
        <Link to="/$workspace/settings/users" params={{ workspace }} className={secondaryLinkClass}>
          Users
        </Link>
      )}
      <Link
        to="/$workspace/settings/api-tokens"
        params={{ workspace }}
        className={secondaryLinkClass}
      >
        API tokens
      </Link>
      <Link
        to="/$workspace/settings/webhooks"
        params={{ workspace }}
        className={secondaryLinkClass}
      >
        Webhooks
      </Link>
      {canViewAudit && (
        <Link
          to="/$workspace/settings/audit-log"
          params={{ workspace }}
          className={secondaryLinkClass}
        >
          Audit log
        </Link>
      )}
      {user?.is_admin && (
        <Link to="/$workspace/settings/jobs" params={{ workspace }} className={secondaryLinkClass}>
          Jobs
        </Link>
      )}
    </SecondaryLayout>
  );
};
