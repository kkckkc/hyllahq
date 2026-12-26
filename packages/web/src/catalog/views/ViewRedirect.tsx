import { t } from '../../i18n/i18n';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import { useWorkspaceId } from '../../workspaces/currentWorkspace';
import { savedViewQuery } from './savedViewQueries';
import { isOpenable, viewSearch } from './viewState';

/** Opens a view known by its id alone, as in a notification. */
export const ViewRedirect = ({ viewId }: { viewId: string }) => {
  const workspace = useWorkspaceId();
  const view = useQuery(savedViewQuery(workspace, viewId));
  if (view.error) return <p role="alert">{t('catalog.thisViewIsNoLonger')}</p>;
  if (!view.data) return null;
  if (!isOpenable(view.data)) return <p role="alert">{t('catalog.viewNotOpenable')}</p>;
  return (
    <Navigate
      to="/$workspace/catalog/$entityTypeId"
      params={{ workspace, entityTypeId: view.data.entity_type_id }}
      search={viewSearch(view.data)}
      replace
    />
  );
};
