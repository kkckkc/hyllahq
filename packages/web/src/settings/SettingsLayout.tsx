import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';

export const SettingsLayout = () => {
  const { data: user } = useQuery(currentUserQuery);

  return (
    <SecondaryLayout label="Settings">
      <Link to="/settings/locales" className={secondaryLinkClass}>
        Locales
      </Link>
      {user?.can_manage_users && (
        <Link to="/settings/users" className={secondaryLinkClass}>
          Users
        </Link>
      )}
    </SecondaryLayout>
  );
};
