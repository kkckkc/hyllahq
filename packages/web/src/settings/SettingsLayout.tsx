import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { useCan } from '../auth/workspaceAccess';
import { SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';

export const SettingsLayout = () => {
  const { data: user } = useQuery(currentUserQuery);
  const canManageMembers = useCan('members.manage');

  return (
    <SecondaryLayout label="Settings">
      <Link to="/settings/locales" className={secondaryLinkClass}>
        Locales
      </Link>
      {canManageMembers && (
        <Link to="/settings/members" className={secondaryLinkClass}>
          Members
        </Link>
      )}
      {user?.can_manage_users && (
        <Link to="/settings/users" className={secondaryLinkClass}>
          Users
        </Link>
      )}
    </SecondaryLayout>
  );
};
