import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { lastSearch } from '../lib/lastSearch';
import { Breadcrumb } from '../routes/Breadcrumb';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { releasesPageKey } from './releasesPageKey';

/** The way back to the list of releases, of the channel it was last limited to. */
export const ReleaseBreadcrumb = ({ page }: { page: string }) => {
  const workspace = useWorkspaceId();
  const channel = lastSearch(releasesPageKey(workspace))?.['channel'];
  return (
    <Breadcrumb current={page}>
      <Link
        to="/$workspace/releases"
        params={{ workspace }}
        search={typeof channel === 'string' ? { channel } : {}}
        activeOptions={{ exact: true }}
      >
        {t('channels.releases')}
      </Link>
    </Breadcrumb>
  );
};
