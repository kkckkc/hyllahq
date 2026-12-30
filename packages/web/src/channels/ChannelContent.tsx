import { CONTENT_KINDS, type Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { hasContentGeneration } from '../ai/contentGeneration';
import { channelAssetsQuery } from '../assets/channelAssetQueries';
import { describeRule } from '../assets/channelAssetsDraft';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { format, t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { Pill } from '../lib/Pill';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelAssetsDialog } from './ChannelAssetsDialog';
import { ChannelBlock } from './ChannelBlock';
import { NarrowedTo } from './ChannelConditions';
import { ChannelContentDialog } from './ChannelContentDialog';
import { describeLevel, TREE_ROLE_LABELS } from './channelDraft';
import { ChannelMappings } from './ChannelMappings';
import { ChannelMarketDialog } from './ChannelMarketDialog';
import styles from './ChannelOverview.module.css';
import { ChannelProductsDialog } from './ChannelProductsDialog';
import { ChannelRequirements } from './ChannelRequirements';
import { renditionWords } from './channelSummary';
import { PassportDialog } from './PassportDialog';
import { passportQuery } from './passportQueries';

type Part = 'products' | 'market' | 'assets' | 'ai' | 'passport';

const SOURCE_LABELS = {
  catalog: () => t('channels.fromCatalog'),
  channel: () => t('channels.ofChannel')
};

const DELIVERY_MODE_LABELS = {
  file: () => t('channels.sendTheFile'),
  link: () => t('channels.sendALink')
};

const yesNo = (yes: boolean) => (yes ? t('channels.yes') : t('channels.no'));

/** What a channel sends and how, one block for each group of settings. */
export const ChannelContent = ({
  channel,
  records,
  inCatalog,
  targets
}: {
  channel: Channel;
  /** How many records it sends; left out when that is not known */
  records?: number | undefined;
  /** How many its catalog has; left out when that is not known */
  inCatalog?: number | undefined;
  /** Where it is delivered; undefined until that is known */
  targets?: readonly DeliveryTarget[] | undefined;
}) => {
  const workspace = useWorkspaceId();
  const canEdit = useCan('schema.edit');
  const [editing, setEditing] = useState<Part | null>(null);
  const close = () => setEditing(null);
  const edit = (part: Part) => (canEdit ? () => setEditing(part) : undefined);

  const locales = useQuery(localesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const trees = useQuery(categoryTreesQuery(workspace));
  const attributes = useQuery(attributesQuery(workspace));
  const assets = useQuery(channelAssetsQuery(workspace, channel.code));
  const roles = useQuery(assetRolesQuery(workspace));
  const passport = useQuery(passportQuery(workspace, channel.code));
  const failure =
    locales.error ??
    catalogs.error ??
    trees.error ??
    attributes.error ??
    assets.error ??
    roles.error ??
    passport.error;

  const nameIn = (list: readonly { code: string; label: string }[] | undefined, code: string) =>
    list?.find(candidate => candidate.code === code)?.label ?? code;
  const localeLabel = (code: string) => nameIn(locales.data, code);
  const catalog = catalogs.data?.find(candidate => candidate.code === channel.catalog_code);
  const content = channel.content_generation;
  const writes = hasContentGeneration(channel);
  const link = passport.data?.digital_link;

  return (
    <>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {!canEdit && <Note>{t('channels.readOnly')}</Note>}
      <div className={styles.trio}>
        <ChannelBlock title={t('common.products')} onEdit={edit('products')}>
          {records !== undefined && (
            <p className={styles.count}>
              <strong>{format().number(records)}</strong>
              {inCatalog !== undefined && (
                <span>
                  {t('channels.ofRecordsIn', {
                    count: inCatalog,
                    catalog:
                      channel.catalog_code === null
                        ? t('catalog.globalCatalog')
                        : nameIn(catalogs.data, channel.catalog_code)
                  })}
                </span>
              )}
            </p>
          )}
          <dl className={styles.facts} data-wide>
            <dt>{t('common.catalog')}</dt>
            <dd>
              {channel.catalog_code === null ? (
                t('catalog.globalCatalog')
              ) : (
                <Link
                  to="/$workspace/channels/catalogs/$catalog"
                  params={{ workspace, catalog: channel.catalog_code }}
                  className={styles.link}
                >
                  {nameIn(catalogs.data, channel.catalog_code)}
                </Link>
              )}
            </dd>
            <dt>{t('channels.sends')}</dt>
            <dd>
              {channel.criteria ? (
                <NarrowedTo channel={channel} />
              ) : channel.catalog_code === null ? (
                t('channels.sendsWorkspace')
              ) : (
                t('channels.sendsAll')
              )}
            </dd>
            <dt>{t('channels.sentAsLevel')}</dt>
            <dd>{describeLevel(channel.syndication_level)}</dd>
            <dt>{t('common.categoryTrees')}</dt>
            <dd>
              {channel.category_trees.length === 0
                ? t('common.none')
                : channel.category_trees
                    .map(
                      tree =>
                        `${nameIn(trees.data, tree.tree_code)} (${TREE_ROLE_LABELS[tree.role]})`
                    )
                    .join(', ')}
            </dd>
            <dt>{t('channels.requiresCategory')}</dt>
            <dd>{yesNo(channel.requires_category)}</dd>
          </dl>
        </ChannelBlock>
        <ChannelBlock title={t('channels.market')} onEdit={edit('market')}>
          <dl className={styles.facts} data-wide>
            <dt>{t('common.languages')}</dt>
            <dd>
              {channel.locale_codes.length === 0
                ? t('common.none')
                : channel.locale_codes.map(localeLabel).join(', ')}
              {channel.catalog_code !== null && (
                <div className={styles.note}>{SOURCE_LABELS[channel.locales_from]()}</div>
              )}
            </dd>
            <dt>{t('channels.currencies')}</dt>
            <dd>
              {channel.currency_codes.length === 0
                ? t('channels.any')
                : channel.currency_codes.join(', ')}
              {channel.catalog_code !== null && (
                <div className={styles.note}>{SOURCE_LABELS[channel.currencies_from]()}</div>
              )}
            </dd>
          </dl>
        </ChannelBlock>
        <ChannelRequirements channel={channel.code} />
      </div>
      <ChannelMappings channel={channel} locales={locales.data} targets={targets} />
      <div className={styles.trio}>
        <ChannelBlock title={t('channels.imagesAndFiles')} onEdit={edit('assets')}>
          {assets.data && (
            <dl className={styles.facts} data-wide>
              <dt>{t('channels.images')}</dt>
              <dd>
                {assets.data.renditions.length === 0
                  ? t('channels.originalImages')
                  : assets.data.renditions.map(rendition => (
                      <div key={rendition.code}>{renditionWords(rendition)}</div>
                    ))}
              </dd>
              <dt>{t('channels.publicImageLinks')}</dt>
              <dd>{yesNo(assets.data.public_images)}</dd>
              <dt>{t('common.video')}</dt>
              <dd>{DELIVERY_MODE_LABELS[assets.data.video]()}</dd>
              <dt>{t('common.documents')}</dt>
              <dd>{DELIVERY_MODE_LABELS[assets.data.document]()}</dd>
              <dt>{t('common.rules')}</dt>
              <dd>
                {assets.data.rules.length === 0
                  ? t('common.none')
                  : assets.data.rules.map(rule => (
                      <div key={rule.id}>
                        {describeRule(rule, code => nameIn(roles.data, code))}
                      </div>
                    ))}
              </dd>
            </dl>
          )}
        </ChannelBlock>
        <ChannelBlock
          title={t('channels.aiContent')}
          {...(!writes && { action: t('channels.setUp') })}
          onEdit={edit('ai')}
        >
          {content && (writes || content.tone !== '') && (
            <dl className={styles.facts} data-wide>
              {writes && (
                <>
                  <dt>{t('common.status')}</dt>
                  <dd>
                    <Pill tone="special">{t('channels.aiOn')}</Pill>
                  </dd>
                </>
              )}
              <dt>{t('ai.tone')}</dt>
              <dd>{content.tone === '' ? '—' : content.tone}</dd>
              {CONTENT_KINDS.map(kind => {
                const target = content[kind];
                return (
                  target && (
                    <div key={kind} className={styles.fact}>
                      <dt>{t(`ai.contentKind.${kind}`)}</dt>
                      <dd>
                        {nameIn(attributes.data, target.attribute)}
                        <div className={styles.note}>
                          {t('channels.atMostCharacters', { count: target.max_length })}
                        </div>
                      </dd>
                    </div>
                  )
                );
              })}
            </dl>
          )}
          {!writes && <p className={styles.note}>{t('channels.aiContentNone')}</p>}
        </ChannelBlock>
        <ChannelBlock
          title={t('channels.passport')}
          {...(passport.data?.enabled === false && { action: t('channels.setUp') })}
          onEdit={edit('passport')}
        >
          {passport.data?.enabled === false && (
            <p className={styles.note}>{t('channels.passportNone')}</p>
          )}
          {passport.data?.enabled && (
            <dl className={styles.facts} data-wide>
              <dt>{t('channels.passportPublic')}</dt>
              <dd>{yesNo(passport.data.public)}</dd>
              <dt>{t('channels.linkGtin')}</dt>
              <dd>
                {link?.gtin_attribute
                  ? nameIn(attributes.data, link.gtin_attribute)
                  : t('common.none')}
              </dd>
              <dt>{t('channels.fieldsInPassport')}</dt>
              <dd>{format().number(channel.attribute_mappings.length)}</dd>
            </dl>
          )}
        </ChannelBlock>
      </div>
      {editing === 'products' && catalogs.data && trees.data && (
        <ChannelProductsDialog
          channel={channel}
          catalogs={catalogs.data}
          trees={trees.data}
          onClose={close}
        />
      )}
      {editing === 'market' && locales.data && catalogs.data && (
        <ChannelMarketDialog
          channel={channel}
          catalog={catalog}
          locales={locales.data}
          onClose={close}
        />
      )}
      {editing === 'assets' && <ChannelAssetsDialog channel={channel} onClose={close} />}
      {editing === 'ai' && <ChannelContentDialog channel={channel} onClose={close} />}
      {editing === 'passport' && <PassportDialog channel={channel} onClose={close} />}
    </>
  );
};
