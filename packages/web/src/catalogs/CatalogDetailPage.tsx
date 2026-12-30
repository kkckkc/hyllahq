import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { ChannelDialog } from '../channels/ChannelDialog';
import styles from '../channels/ChannelOverview.module.css';
import { channelsQuery } from '../channels/channelQueries';
import { homeChannelsQuery } from '../home/homeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { MenuText } from '../lib/MenuText';
import { localesQuery } from '../locales/localeQueries';
import { Breadcrumb } from '../routes/Breadcrumb';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CatalogAssortmentPanel } from './CatalogAssortmentPanel';
import { CatalogChannelsPanel } from './CatalogChannelsPanel';
import { CatalogDialog } from './CatalogDialog';
import { CatalogMarketDialog } from './CatalogMarketDialog';
import { CatalogMarketPanel } from './CatalogMarketPanel';
import { CatalogNameDialog } from './CatalogNameDialog';
import { catalogOverviewQuery, catalogSizesQuery, catalogsQuery } from './catalogQueries';
import { CatalogReadinessPanel } from './CatalogReadinessPanel';
import { CatalogValuesPanel } from './CatalogValuesPanel';
import { DeleteCatalogDialog } from './DeleteCatalogDialog';

type DialogName = 'name' | 'rules' | 'market' | 'copy' | 'delete' | 'channel';

/** One catalog: what it holds, what differs in it, its channels and how ready it is. */
export const CatalogDetailPage = ({ code }: { code: string }) => {
  const catalogs = useQuery(catalogsQuery(useWorkspaceId()));
  const catalog = catalogs.data?.find(candidate => candidate.code === code);
  if (catalog) return <CatalogDetail key={code} catalog={catalog} />;
  return (
    <div className={styles.page}>
      {catalogs.error && <p role="alert">{errorMessage(catalogs.error)}</p>}
      {catalogs.data && <p>{t('common.notFound')}</p>}
    </div>
  );
};

const CatalogDetail = ({ catalog }: { catalog: Catalog }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canView = useCanSomewhere('data.view');
  const canEdit = useCan('schema.edit');
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const close = () => setDialog(null);

  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const health = useQuery({ ...homeChannelsQuery(workspace), enabled: canView });
  const sizes = useQuery({ ...catalogSizesQuery(workspace), enabled: canView });
  const overview = useQuery({
    ...catalogOverviewQuery(workspace, catalog.code),
    enabled: canView
  });
  const own = channels.data?.filter(channel => channel.catalog_code === catalog.code);

  const remove = useMutation({
    mutationFn: () => api.catalogs.delete({ workspace, catalog: catalog.code }),
    onSuccess: async () => {
      await navigate({ to: '/$workspace/channels', params: { workspace } });
      await queryClient.invalidateQueries({ queryKey: ['catalogs'] });
    }
  });
  const failure = channels.error ?? locales.error ?? health.error ?? sizes.error ?? overview.error;

  return (
    <div className={styles.page}>
      <Breadcrumb current={catalog.label}>
        <Link to="/$workspace/channels" params={{ workspace }} activeOptions={{ exact: true }}>
          {t('common.catalogsChannels')}
        </Link>
      </Breadcrumb>
      <PageHeader
        eyebrow={t('common.catalog')}
        title={catalog.label}
        subtitle={<code>{catalog.code}</code>}
      >
        {canEdit && (
          <>
            <Button variant="outline" tone="neutral" onClick={() => setDialog('name')}>
              {t('common.edit')}
            </Button>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="outline"
                    tone="neutral"
                    aria-label={t('channels.moreActions', { channel: catalog.label })}
                  />
                }
              >
                <MoreIcon />
              </MenuTrigger>
              <MenuContent align="end">
                <MenuItem onClick={() => setDialog('copy')}>
                  <MenuText text={t('catalogs.copy')} hint={t('catalogs.copyHint')} />
                </MenuItem>
                <MenuItem
                  tone="danger"
                  icon={<TrashIcon />}
                  onClick={() => {
                    remove.reset();
                    setDialog('delete');
                  }}
                >
                  {t('catalogs.delete')}
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <div className={styles.pairs}>
        <CatalogAssortmentPanel
          catalog={catalog}
          records={sizes.data?.catalogs.find(size => size.catalog === catalog.code)?.records}
          types={overview.data?.types ?? []}
          onEdit={canEdit ? () => setDialog('rules') : undefined}
        />
        <CatalogMarketPanel
          catalog={catalog}
          locales={locales.data ?? []}
          onEdit={canEdit ? () => setDialog('market') : undefined}
        />
        {overview.data && own && (
          <CatalogReadinessPanel
            catalog={catalog}
            rows={overview.data.completeness}
            hasChannels={own.length > 0}
          />
        )}
        {own && (
          <CatalogChannelsPanel
            channels={own}
            health={health.data}
            onAdd={canEdit ? () => setDialog('channel') : undefined}
          />
        )}
      </div>
      {overview.data && (
        <CatalogValuesPanel
          catalog={catalog}
          attributes={overview.data.attributes}
          types={overview.data.types}
        />
      )}
      {dialog === 'name' && <CatalogNameDialog catalog={catalog} onClose={close} />}
      {dialog === 'rules' && <CatalogDialog catalog={catalog} onClose={close} />}
      {dialog === 'copy' && (
        <CatalogDialog
          catalog={null}
          copied={catalog}
          onCreated={code =>
            void navigate({
              to: '/$workspace/channels/catalogs/$catalog',
              params: { workspace, catalog: code }
            })
          }
          onClose={close}
        />
      )}
      {dialog === 'market' && own && locales.data && (
        <CatalogMarketDialog
          catalog={catalog}
          channels={own}
          locales={locales.data}
          onClose={close}
        />
      )}
      {dialog === 'channel' && locales.data && catalogs.data && (
        <ChannelDialog
          channel={null}
          initialCatalog={catalog.code}
          locales={locales.data}
          catalogs={catalogs.data}
          onCreated={code =>
            void navigate({
              to: '/$workspace/channels/$channel',
              params: { workspace, channel: code },
              search: { tab: 'products' }
            })
          }
          onClose={close}
        />
      )}
      {dialog === 'delete' && own && (
        <DeleteCatalogDialog
          catalog={catalog}
          channels={own}
          pending={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate()}
          onClose={close}
        />
      )}
    </div>
  );
};
