import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { lastSearch } from '../lib/lastSearch';
import { Breadcrumb } from '../routes/Breadcrumb';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { readReleasesSearch } from './releasesSearch';
import { releasesPageKey } from './releasesPageKey';

/** What the list of releases was last limited to, for the way back to it. */
export const useReleasesSearch = () => {
  return readReleasesSearch(lastSearch(releasesPageKey(useWorkspaceId())) ?? {});
};

/** The way back to the list of releases, as it was last limited. */
export const ReleaseBreadcrumb = ({ page }: { page: string }) => {
  const workspace = useWorkspaceId();
  const search = useReleasesSearch();
  return (
    <Breadcrumb current={page}>
      <Link
        to="/$workspace/releases"
        params={{ workspace }}
        search={search}
        activeOptions={{ exact: true }}
      >
        {t('channels.releases')}
      </Link>
    </Breadcrumb>
  );
};
