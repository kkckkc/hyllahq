import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { CatalogDialog } from '../catalogs/CatalogDialog';
import { countryName } from '../catalogs/countryName';
import { CatalogProblems } from '../catalogs/CatalogProblems';
import { catalogSizesQuery, catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { homeChannelsQuery } from '../home/homeQueries';
import { format, t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { Pill } from '../lib/Pill';
import { PageHeader } from '../routes/PageHeader';
import { useChannelTargets } from '../targets/targetQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelCards } from './ChannelCards';
import { ChannelDialog } from './ChannelDialog';
import styles from './ChannelOverview.module.css';
import {
  type CatalogSection,
  catalogSections,
  currenciesOf,
  localesOf,
  mixesDeliveries
} from './channelOverview';
import { channelsQuery } from './channelQueries';
import { undecidedTargetsQuery } from './deliveryQueries';
import { MixedTargetsNote } from './MixedTargetsNote';
import { PassportTemplateDialog } from './PassportTemplateDialog';
import { ReleasePolicyDialog } from './ReleasePolicyDialog';

type Dialogs =
  | { kind: 'catalog' }
  | { kind: 'channel'; catalogCode: string | null }
  | { kind: 'passport' }
  | { kind: 'policy' };

/** Every catalog with the channels that publish from it. */
export const ChannelsPage = () => {
  const workspace = useWorkspaceId();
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
  const targets = useChannelTargets({ enabled: canView });
  const [dialog, setDialog] = useState<Dialogs | null>(null);
  const navigate = useNavigate();
  const close = () => setDialog(null);

  const failure =
    channels.error ??
    locales.error ??
    catalogs.error ??
    trees.error ??
    health.error ??
    sizes.error ??
    targets.error ??
    undecided.error;
  const localeList = locales.data ?? [];
  const labelOf = (code: string) => localeList.find(locale => locale.code === code)?.label ?? code;

  const section = ({ catalog, channels: list }: CatalogSection) => {
    const name = catalog?.label ?? t('catalog.globalCatalog');
    const total = sizes.data?.records;
    const records =
      catalog === null
        ? total
        : sizes.data?.catalogs.find(size => size.catalog === catalog.code)?.records;
    // What the catalog leaves open is the sum of what its channels have
    const localeCodes = catalog?.locale_codes.length
      ? catalog.locale_codes
      : list.length > 0
        ? localesOf(list)
        : null;
    const currencies = catalog?.currency_codes.length
      ? catalog.currency_codes
      : list.length > 0
        ? (currenciesOf(list) ?? 'any')
        : null;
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
            <h2>
              {catalog === null ? (
                name
              ) : (
                <Link
                  to="/$workspace/channels/catalogs/$catalog"
                  params={{ workspace, catalog: catalog.code }}
                  className={styles.link}
                >
                  {name}
                </Link>
              )}
            </h2>
            {catalog === null && <Pill>{t('channels.defaultCatalog')}</Pill>}
          </div>
          {catalog === null && <p className={styles.note}>{t('channels.globalText')}</p>}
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
                  {catalog?.criteria && (
                    <div className={styles.note}>{t('channels.byConditions')}</div>
                  )}
                </dd>
              </>
            )}
            <dt>{t('catalogs.country')}</dt>
            <dd>
              {catalog === null
                ? t('common.all')
                : catalog.country === null
                  ? t('catalogs.notSet')
                  : countryName(catalog.country)}
            </dd>
            {localeCodes && (
              <>
                <dt>{t('common.languages')}</dt>
                <dd>
                  {localeCodes.length === 0
                    ? t('common.none')
                    : localeCodes.map(labelOf).join(', ')}
                </dd>
              </>
            )}
            {currencies && (
              <>
                <dt>{t('channels.currencies')}</dt>
                <dd>{currencies === 'any' ? t('channels.any') : currencies.join(', ')}</dd>
              </>
            )}
          </dl>
          {catalog?.criteria && <CatalogProblems catalog={catalog} />}
          {catalog !== null && (
            <div>
              <Link
                to="/$workspace/channels/catalogs/$catalog"
                params={{ workspace, catalog: catalog.code }}
                className={styles.textLink}
                aria-label={t('channels.openCatalogNamed', { catalog: name })}
              >
                {t('channels.openCatalog')}
              </Link>
            </div>
          )}
        </div>
        <ChannelCards
          name={name}
          channels={list}
          canEdit={canEdit}
          health={health.data}
          onAdd={
            canEdit
              ? () => setDialog({ kind: 'channel', catalogCode: catalog?.code ?? null })
              : undefined
          }
        />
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
            <Button variant="outline" tone="neutral" onClick={() => setDialog({ kind: 'catalog' })}>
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
                  to="/$workspace/channels/$channel/targets/$id"
                  params={{ workspace, channel: target.channel, id: target.id }}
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
        <Pill>{t('catalog.sharedContent')}</Pill>
        <span aria-hidden="true">→</span>
        <Pill>{t('common.catalog')}</Pill>
        <span aria-hidden="true">→</span>
        <Pill>{t('common.channel')}</Pill>
        {t('channels.mostSpecificWins')}
      </p>
      {targets.channels
        .filter(one => mixesDeliveries(one.targets))
        .map(({ channel }) => (
          <MixedTargetsNote key={channel.code} channel={channel} />
        ))}
      {catalogs.data && channels.data && (
        <div className={styles.catalogs}>
          {catalogSections(catalogs.data, channels.data).map(section)}
        </div>
      )}
      {canEdit && catalogs.data?.length === 0 && channels.data?.length === 0 && (
        <section aria-labelledby="first-channel" className={styles.panel}>
          <h2 id="first-channel">{t('channels.startTitle')}</h2>
          <p className={styles.intro}>{t('channels.startText')}</p>
          <ol className={styles.chain}>
            <li>
              <h3>{t('common.catalog')}</h3>
              <p className={styles.note}>{t('channels.startCatalog')}</p>
            </li>
            <li>
              <h3>{t('common.channel')}</h3>
              <p className={styles.note}>{t('channels.startChannel')}</p>
            </li>
            <li>
              <h3>{t('targets.deliveryTarget')}</h3>
              <p className={styles.note}>{t('channels.startTarget')}</p>
            </li>
          </ol>
          <div className={styles.actions}>
            <Button onClick={() => setDialog({ kind: 'channel', catalogCode: null })}>
              {t('channels.newChannel')}
            </Button>
            <Button variant="outline" tone="neutral" onClick={() => setDialog({ kind: 'catalog' })}>
              {t('catalogs.newCatalog')}
            </Button>
          </div>
        </section>
      )}
      {dialog?.kind === 'catalog' && <CatalogDialog catalog={null} onClose={close} />}
      {dialog?.kind === 'channel' && (
        <ChannelDialog
          channel={null}
          initialCatalog={dialog.catalogCode}
          locales={localeList}
          catalogs={catalogs.data ?? []}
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
      {dialog?.kind === 'passport' && (
        <PassportTemplateDialog
          locales={localeList}
          catalogs={catalogs.data ?? []}
          onClose={close}
        />
      )}
      {dialog?.kind === 'policy' && <ReleasePolicyDialog onClose={close} />}
    </div>
  );
};
