import type { Channel } from '@hyllahq/api-types/channelsContract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { t } from '../i18n/i18n';
import { lastSearch } from '../lib/lastSearch';
import { Breadcrumb } from '../routes/Breadcrumb';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { channelPageKey, channelPageSearch } from './channelPageSearch';

const EXACT = { exact: true };

/** The way to a channel, or to a page under it, from which it leads back to the tab last open. */
export const ChannelBreadcrumb = ({
  channel,
  page
}: {
  channel: Channel;
  /** The page under the channel; left out on the page of the channel itself */
  page?: string;
}) => {
  const workspace = useWorkspaceId();
  const catalogs = useQuery(catalogsQuery(workspace));
  const { catalog_code: catalog } = channel;
  // Come from elsewhere, it leads to the tab that the pages under a channel are opened from
  const back = lastSearch(channelPageKey(workspace, channel.code)) ?? { tab: 'targets' };
  return (
    <Breadcrumb current={page ?? channel.label}>
      <Link to="/$workspace/channels" params={{ workspace }} activeOptions={EXACT}>
        {t('common.catalogsChannels')}
      </Link>
      {catalog === null ? (
        <span>{t('catalog.globalCatalog')}</span>
      ) : (
        <Link
          to="/$workspace/channels/catalogs/$catalog"
          params={{ workspace, catalog }}
          activeOptions={EXACT}
        >
          {catalogs.data?.find(one => one.code === catalog)?.label ?? catalog}
        </Link>
      )}
      {page !== undefined && (
        <Link
          to="/$workspace/channels/$channel"
          params={{ workspace, channel: channel.code }}
          search={channelPageSearch(back)}
          activeOptions={EXACT}
        >
          {channel.label}
        </Link>
      )}
    </Breadcrumb>
  );
};
