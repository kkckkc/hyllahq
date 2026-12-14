import { t } from '../i18n/i18n';
import { Link } from '@tanstack/react-router';
import { visiblePages } from '../navigation/pages';
import { useNavContext } from '../navigation/useNavContext';
import { SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const SettingsLayout = () => {
  const workspace = useWorkspaceId();
  const pages = visiblePages(useNavContext()).filter(page => page.section === 'settings');

  return (
    <SecondaryLayout label={t('common.settings')}>
      {pages.map(page => (
        <Link
          key={page.id}
          to={page.to}
          params={{ workspace }}
          search={{}}
          className={secondaryLinkClass}
        >
          {page.label}
        </Link>
      ))}
    </SecondaryLayout>
  );
};
