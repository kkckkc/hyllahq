import { t } from '../i18n/i18n';
import { Link } from '@tanstack/react-router';
import { settingsMenu } from '../navigation/pages';
import { useNavContext } from '../navigation/useNavContext';
import { SecondaryGroup, SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const SettingsLayout = () => {
  const workspace = useWorkspaceId();
  const menu = settingsMenu(useNavContext());

  return (
    // The headings of the groups take the place of one for the whole menu
    <SecondaryLayout label={t('common.settings')} header={false}>
      {menu.map(({ group, pages }) => (
        <SecondaryGroup key={group.id} label={group.label}>
          {pages.map(page => (
            <li key={page.id}>
              <Link to={page.to} params={{ workspace }} search={{}} className={secondaryLinkClass}>
                {page.label}
              </Link>
            </li>
          ))}
        </SecondaryGroup>
      ))}
    </SecondaryLayout>
  );
};
