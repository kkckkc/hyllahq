import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { CatalogDialog } from '../catalogs/CatalogDialog';
import { CatalogProblems } from '../catalogs/CatalogProblems';
import { catalogSizesQuery, catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { homeChannelsQuery } from '../home/homeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelCard } from './ChannelCard';
import { ChannelDialog } from './ChannelDialog';
import styles from './ChannelOverview.module.css';
import {
  type CatalogSection,
  catalogSections,
  currenciesOf,
  localesOf,
  shareOf
} from './channelOverview';
import { channelsQuery } from './channelQueries';
import { undecidedTargetsQuery } from './deliveryQueries';
import { PassportTemplateDialog } from './PassportTemplateDialog';
import { ReleasePolicyDialog } from './ReleasePolicyDialog';

type Dialogs =
  | { kind: 'catalog'; catalog: Catalog | null }
  | { kind: 'channel'; catalogCode: string | null }
  | { kind: 'passport' }
  | { kind: 'policy' };

/** Every catalog with the channels that publish from it. */
export const ChannelsPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canView = useCanSomewhere('data.view');
  const canEdit = useCan('schema.edit');
  const canManagePolicy = useCan('members.manage');
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const trees = useQuery(categoryTreesQuery(workspace));
  const health = useQuery({ ...homeChannelsQuery(workspace), enabled: canView });
  const sizes = useQuery({ ...catalogSizesQuery(workspace), enabled: canView });
  const undecided = useQuery({ ...undecidedTargetsQuery(workspace), enabled: canEdit });
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const [deleting, setDeleting] = useState<Catalog | null>(null);
  const close = () => setDialog(null);

  const remove = useMutation({
    mutationFn: (code: string) => api.catalogs.delete({ workspace, catalog: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catalogs'] })
  });

  const failure =
    channels.error ??
    locales.error ??
    catalogs.error ??
    trees.error ??
    health.error ??
    sizes.error ??
    undecided.error ??
    remove.error;
  const localeList = locales.data ?? [];
  const labelOf = (code: string) => localeList.find(locale => locale.code === code)?.label ?? code;

  const section = ({ catalog, channels: list }: CatalogSection) => {
    const name = catalog?.label ?? t('catalog.globalCatalog');
    const total = sizes.data?.records;
    const records =
      catalog === null
        ? total
        : sizes.data?.catalogs.find(size => size.catalog === catalog.code)?.records;
    const localeCodes = localesOf(list);
    const currencies = currenciesOf(list);
    return (
      <section
        key={catalog === null ? 'global' : `catalog:${catalog.code}`}
        aria-label={name}
        className={styles.catalog}
      >
        <div className={styles.about}>
          <div className={styles.name}>
            <span
              className={styles.badge}
              data-global={catalog === null ? 'true' : undefined}
              aria-hidden="true"
            >
              {catalog === null ? '★' : catalog.code.slice(0, 2)}
            </span>
            <h2>{name}</h2>
          </div>
          <dl className={styles.facts}>
            {records !== undefined && total !== undefined && (
              <>
                <dt>{t('channels.assortment')}</dt>
                <dd>
                  {catalog === null
                    ? t('channels.allRecords', { count: total })
                    : t('channels.recordsOfTotal', {
                        records: format().number(records),
                        total: format().number(total)
                      })}
                </dd>
              </>
            )}
            {catalog?.criteria && (
              <>
                <dt>{t('catalogs.filledBy')}</dt>
                <dd>{t('catalogs.filledByConditions')}</dd>
              </>
            )}
            {list.length > 0 && (
              <>
                <dt>{t('common.languages')}</dt>
                <dd>
                  {localeCodes.length === 0
                    ? t('common.none')
                    : localeCodes.map(labelOf).join(', ')}
                </dd>
                <dt>{t('channels.currencies')}</dt>
                <dd>{currencies === null ? t('channels.any') : currencies.join(', ')}</dd>
              </>
            )}
          </dl>
          {records !== undefined && total !== undefined && (
            <span className={styles.bar} aria-hidden="true">
              <span style={{ width: `${shareOf(records, total)}%` }} />
            </span>
          )}
          {catalog?.criteria && <CatalogProblems catalog={catalog} />}
          {canEdit && catalog !== null && (
            <div className={styles.actions}>
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                onClick={() => setDialog({ kind: 'catalog', catalog })}
              >
                {t('channels.editCatalog')}
              </Button>
              <Button
                variant="ghost"
                tone="danger"
                size="sm"
                onClick={() => {
                  remove.reset();
                  setDeleting(catalog);
                }}
              >
                {t('channels.deleteCatalog')}
              </Button>
            </div>
          )}
        </div>
        <div className={styles.cards}>
          {list.map(channel => (
            <ChannelCard
              key={channel.code}
              channel={channel}
              health={health.data?.find(row => row.channel === channel.code)}
            />
          ))}
          {canEdit ? (
            <button
              type="button"
              className={styles.add}
              onClick={() => setDialog({ kind: 'channel', catalogCode: catalog?.code ?? null })}
            >
              {t('channels.addChannelTo', { catalog: name })}
            </button>
          ) : (
            list.length === 0 && <p className={styles.note}>{t('channels.noChannelsHere')}</p>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.dataInOut')}
        title={t('common.catalogsChannels')}
        subtitle={<span className={styles.intro}>{t('channels.catalogsChannelsIntro')}</span>}
      >
        {canManagePolicy && (
          <Button variant="ghost" onClick={() => setDialog({ kind: 'policy' })}>
            {t('channels.publicationPolicy')}
          </Button>
        )}
        {canEdit && (
          <>
            <Button variant="ghost" onClick={() => setDialog({ kind: 'passport' })}>
              {t('channels.newBatteryPassport')}
            </Button>
            <Button
              variant="outline"
              tone="neutral"
              onClick={() => setDialog({ kind: 'catalog', catalog: null })}
            >
              {t('catalogs.newCatalog')}
            </Button>
            <Button onClick={() => setDialog({ kind: 'channel', catalogCode: null })}>
              {t('channels.newChannel')}
            </Button>
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {undecided.data && undecided.data.length > 0 && (
        <section aria-labelledby="undecided-targets" className={styles.undecided}>
          <h2 id="undecided-targets">{t('channels.undecidedTargets')}</h2>
          <p>{t('channels.undecidedTargetsText')}</p>
          <ul>
            {undecided.data.map(target => (
              <li key={target.id}>
                <Link
                  to="/$workspace/channels/$channel"
                  params={{ workspace, channel: target.channel }}
                  search={{}}
                >
                  {channels.data?.find(channel => channel.code === target.channel)?.label ??
                    target.channel}
                  {' · '}
                  {target.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className={styles.resolution}>
        {t('channels.valueResolves')}
        <span className={styles.step}>{t('catalog.sharedContent')}</span>
        <span aria-hidden="true">→</span>
        <span className={styles.step} data-scope="catalog">
          {t('common.catalog')}
        </span>
        <span aria-hidden="true">→</span>
        <span className={styles.step} data-scope="channel">
          {t('common.channel')}
        </span>
        {t('channels.mostSpecificWins')}
      </p>
      {catalogs.data && channels.data && (
        <div className={styles.catalogs}>
          {catalogSections(catalogs.data, channels.data).map(section)}
        </div>
      )}
      {dialog?.kind === 'catalog' && <CatalogDialog catalog={dialog.catalog} onClose={close} />}
      {dialog?.kind === 'channel' && (
        <ChannelDialog
          channel={null}
          initialCatalog={dialog.catalogCode}
          locales={localeList}
          catalogs={catalogs.data ?? []}
          trees={trees.data ?? []}
          onClose={close}
        />
      )}
      {dialog?.kind === 'passport' && (
        <PassportTemplateDialog
          locales={localeList}
          catalogs={catalogs.data ?? []}
          onClose={close}
        />
      )}
      {dialog?.kind === 'policy' && <ReleasePolicyDialog onClose={close} />}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.label })}</AlertDialogTitle>
          <AlertDialogDescription>{t('catalogs.aCatalogThatAChannel')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.code)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
