import type { Catalog, CatalogOverview } from '@hyllahq/api-types/catalogsContract';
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
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan, useCanSomewhere } from '../auth/workspaceAccess';
import { displayValue } from '../catalog/levelAttributes';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { ChannelCards } from '../channels/ChannelCards';
import { ChannelDialog } from '../channels/ChannelDialog';
import styles from '../channels/ChannelOverview.module.css';
import { shareOf } from '../channels/channelOverview';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { homeChannelsQuery } from '../home/homeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { Breadcrumb } from '../routes/Breadcrumb';
import { PageHeader } from '../routes/PageHeader';
import { labelOf } from '../rules/ruleScopes';
import { rulesQuery } from '../rules/ruleQueries';
import { RuleStatusBadge } from '../rules/RuleStatusBadge';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CatalogDialog } from './CatalogDialog';
import { CatalogMarketDialog } from './CatalogMarketDialog';
import { CatalogMarketPanel } from './CatalogMarketPanel';
import { catalogDefaults, catalogRecordsSearch, readinessByLanguage } from './catalogOverview';
import { CatalogProblems } from './CatalogProblems';
import { catalogOverviewQuery, catalogSizesQuery, catalogsQuery } from './catalogQueries';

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
  const [dialog, setDialog] = useState<'edit' | 'market' | 'delete' | 'channel' | null>(null);
  const close = () => setDialog(null);

  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const trees = useQuery(categoryTreesQuery(workspace));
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
  const failure =
    remove.error ??
    channels.error ??
    locales.error ??
    trees.error ??
    health.error ??
    sizes.error ??
    overview.error;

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
            <Button
              variant="ghost"
              tone="danger"
              onClick={() => {
                remove.reset();
                setDialog('delete');
              }}
            >
              {t('common.delete')}
            </Button>
            <Button onClick={() => setDialog('edit')}>{t('common.edit')}</Button>
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      <div className={styles.columns}>
        <AssortmentPanel
          catalog={catalog}
          records={sizes.data?.catalogs.find(size => size.catalog === catalog.code)?.records}
          total={sizes.data?.records}
          types={overview.data?.types ?? []}
        />
        <CatalogMarketPanel
          catalog={catalog}
          locales={locales.data ?? []}
          onEdit={canEdit ? () => setDialog('market') : undefined}
        />
        {own && (
          <section aria-labelledby="catalog-channels" className={styles.panel} data-wide="true">
            <h2 id="catalog-channels">{t('common.channels')}</h2>
            <ChannelCards
              name={catalog.label}
              channels={own}
              health={health.data}
              onAdd={canEdit ? () => setDialog('channel') : undefined}
            />
          </section>
        )}
        {overview.data && own && (
          <ReadinessPanel
            catalog={catalog}
            rows={overview.data.completeness}
            hasChannels={own.length > 0}
          />
        )}
        {overview.data && (
          <ValuesPanel
            catalog={catalog}
            attributes={overview.data.attributes}
            types={overview.data.types}
          />
        )}
      </div>
      {dialog === 'edit' && <CatalogDialog catalog={catalog} onClose={close} />}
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
      <AlertDialog open={dialog === 'delete'} onOpenChange={open => !open && close()}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: catalog.label })}</AlertDialogTitle>
          <AlertDialogDescription>{t('catalogs.aCatalogThatAChannel')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => remove.mutate()}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

/** How many records the catalog has, how they get in and the lists of them. */
const AssortmentPanel = ({
  catalog,
  records,
  total,
  types
}: {
  catalog: Catalog;
  /** Left out while it loads, or for someone who cannot see records */
  records: number | undefined;
  total: number | undefined;
  types: CatalogOverview['types'];
}) => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace)).data ?? [];
  return (
    <section aria-labelledby="catalog-assortment" className={styles.panel}>
      <h2 id="catalog-assortment">{t('channels.assortment')}</h2>
      <dl className={styles.facts}>
        {records !== undefined && total !== undefined && (
          <>
            <dt>{t('common.records')}</dt>
            <dd>
              {t('channels.recordsOfTotal', {
                records: format().number(records),
                total: format().number(total)
              })}
            </dd>
          </>
        )}
        <dt>{t('catalogs.filledBy')}</dt>
        <dd>{t(catalog.criteria ? 'catalogs.filledByConditions' : 'catalogs.byHand')}</dd>
      </dl>
      {records !== undefined && total !== undefined && (
        <span className={styles.bar} aria-hidden="true">
          <span style={{ width: `${shareOf(records, total)}%` }} />
        </span>
      )}
      {catalog.criteria && <CatalogProblems catalog={catalog} />}
      {entityTypes.length > 0 && types.length > 0 && (
        <ul className={styles.rows}>
          {entityTypes.flatMap(type => {
            const count = types.find(one => one.entity_type_id === type.id);
            return count === undefined
              ? []
              : [
                  <li key={type.id}>
                    <span>
                      {type.label}
                      {' · '}
                      {format().number(count.products)}
                      {count.variants > 0 &&
                        ` · ${t('catalogs.variantCount', { count: count.variants })}`}
                    </span>
                    <Link
                      to="/$workspace/catalog/$entityTypeId"
                      params={{ workspace, entityTypeId: type.id }}
                      search={catalogRecordsSearch(catalog.code)}
                      className={styles.link}
                      aria-label={t('catalogs.openTypeInList', { type: type.label })}
                    >
                      {t('catalogs.openInList')}
                    </Link>
                  </li>
                ];
          })}
        </ul>
      )}
    </section>
  );
};

/** The attributes that can have a value for the catalog, those that have any first. */
const ValuesPanel = ({
  catalog,
  attributes,
  types
}: {
  catalog: Catalog;
  attributes: CatalogOverview['attributes'];
  types: CatalogOverview['types'];
}) => {
  const workspace = useWorkspaceId();
  const all = useQuery(attributesQuery(workspace)).data;
  const locales = useQuery(localesQuery(workspace)).data;
  const rules = useQuery(rulesQuery(workspace)).data ?? [];
  const canEdit = useCan('schema.edit');
  return (
    <section aria-labelledby="catalog-values" className={styles.panel}>
      <h2 id="catalog-values">{t('catalogs.valuesIn', { catalog: catalog.label })}</h2>
      <p className={styles.note}>
        {t(attributes.length === 0 ? 'catalogs.noValuesCanDiffer' : 'catalogs.valuesHint')}
      </p>
      {all && attributes.length > 0 && (
        <ul className={styles.rows}>
          {attributes
            .map(one => ({
              ...one,
              attribute: all.find(({ id }) => id === one.attribute_id),
              defaults: catalogDefaults(rules, catalog.code, one.attribute_id)
            }))
            .toSorted(
              (a, b) =>
                Number(b.defaults.length > 0) - Number(a.defaults.length > 0) ||
                b.records - a.records
            )
            .map(({ attribute_id: id, attribute, records, defaulted, defaults }) => (
              <li key={id}>
                <span>{attribute?.label ?? id}</span>
                <span>
                  {[
                    records === 0
                      ? t('common.none')
                      : t('catalogs.recordCount', { count: records }),
                    ...(defaulted > 0 ? [t('catalogs.defaultedCount', { count: defaulted })] : [])
                  ].join(' · ')}
                </span>
                {canEdit && defaults.length === 0 && (
                  <Link
                    to="/$workspace/rules/new"
                    params={{ workspace }}
                    search={{
                      catalog: catalog.code,
                      attribute: id,
                      ...(types.length === 1 ? { type: types[0]!.entity_type_id } : {})
                    }}
                    className={styles.link}
                    aria-label={t('catalogs.setDefaultFor', { attribute: attribute?.label ?? id })}
                  >
                    {t('catalogs.setDefault')}
                  </Link>
                )}
                {defaults.map(({ rule, values }) => (
                  <div key={rule.id} className={styles.default}>
                    <span>
                      {t('catalogs.default')}
                      {': '}
                      {values
                        .map(([locale, value]) =>
                          [
                            ...(locale === '' ? [] : [labelOf(locales, locale)]),
                            displayValue(value, attribute)
                          ].join(': ')
                        )
                        .join(' · ')}
                    </span>
                    {rule.status !== 'active' && <RuleStatusBadge status={rule.status} />}
                    {canEdit ? (
                      <Link
                        to="/$workspace/rules/$code/edit"
                        params={{ workspace, code: rule.code }}
                        className={styles.link}
                        aria-label={t('catalogs.editDefaultOf', { rule: rule.name })}
                      >
                        {t('catalogs.editDefault')}
                      </Link>
                    ) : (
                      <span>{rule.name}</span>
                    )}
                  </div>
                ))}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
};

/** How many records have all that each channel requires, language by language. */
const ReadinessPanel = ({
  catalog,
  rows,
  hasChannels
}: {
  catalog: Catalog;
  rows: CatalogOverview['completeness'];
  hasChannels: boolean;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const labelIn = (list: readonly { code: string; label: string }[], code: string) =>
    list.find(one => one.code === code)?.label ?? code;
  const languages = readinessByLanguage(rows);
  return (
    <section aria-labelledby="catalog-readiness" className={styles.panel} data-wide="true">
      <h2 id="catalog-readiness">{t('catalogs.readyFor', { catalog: catalog.label })}</h2>
      <p className={styles.note}>
        {t(
          !hasChannels
            ? 'catalogs.readyNoChannels'
            : languages.length === 0
              ? 'catalogs.readyNothingRequired'
              : 'catalogs.readyHint'
        )}
      </p>
      {languages.map(({ locale, channels: scored }) => {
        const language = locale === '' ? t('common.all') : labelIn(locales, locale);
        return (
          <div key={locale}>
            <h3>{language}</h3>
            <ul className={styles.rows} aria-label={language}>
              {scored.map(({ channel, records, complete, incomplete }) => (
                <li key={channel}>
                  <span>{labelIn(channels, channel)}</span>
                  <span>
                    {t('catalogs.completeOf', {
                      share: format().percent(Math.floor(shareOf(complete, records))),
                      complete: format().number(complete),
                      records: format().number(records)
                    })}
                  </span>
                  {incomplete.map(({ entityTypeId, products }) => (
                    <Link
                      key={entityTypeId}
                      to="/$workspace/catalog/$entityTypeId"
                      params={{ workspace, entityTypeId }}
                      search={catalogRecordsSearch(catalog.code, { channel, locale })}
                      className={styles.link}
                    >
                      {t('catalogs.incompleteOfType', {
                        count: products,
                        type: types.find(type => type.id === entityTypeId)?.label ?? entityTypeId
                      })}
                    </Link>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
};
