import { format, t } from '../i18n/i18n';
import type { PreviewItem } from '@hyllahq/api-types/assetDeliveryContract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { Preview } from './AssetLibraryPage';
import { assetPreviewQuery } from './channelAssetQueries';
import { describeRule, FORMAT_LABELS, HELD_BACK_LABELS } from './channelAssetsDraft';
import { formatSize } from './assetFormat';
import styles from './ChannelPreview.module.css';

/** How an asset is delivered, such as “WebP 2000 × 1500 · 120 KB, JPG 1200 × 1200 · 80 KB”. */
const deliveryText = (item: PreviewItem) => {
  if (item.as === 'link') return t('assets.sentAsALink');
  if (item.as === 'file') return t('assets.sentAsTheOriginal');
  return item.renditions
    .map(rendition =>
      rendition.ready
        ? `${FORMAT_LABELS[rendition.format]} ${rendition.width} × ${rendition.height} · ${formatSize(rendition.size ?? 0)}`
        : t('assets.notGeneratedYet', { format: FORMAT_LABELS[rendition.format] })
    )
    .join(', ');
};

const localeNote = (label: string, locale: string | null, shown: string) =>
  locale === null
    ? null
    : locale === shown
      ? label
      : `${label}${t('assets.fromLocale', { locale })}`;

const Item = ({ item, shown }: { item: PreviewItem; shown: string }) => {
  const notes = [
    item.alt === null
      ? null
      : t('assets.altText', { alt: item.alt }) +
        (item.alt_locale === shown ? '' : t('assets.fromLocale', { locale: item.alt_locale })),
    localeNote(t('assets.languageVersion'), item.version_locale, shown),
    localeNote(t('assets.caption'), item.caption_locale, shown)
  ].filter(note => note !== null);
  return (
    <li className={styles.item} data-held={!item.delivered}>
      <div className={styles.thumb}>
        <Preview asset={item.asset} size="card" />
      </div>
      <div className={styles.details}>
        <span className={styles.name} title={item.asset.name}>
          {item.asset.name}
        </span>
        <span className={styles.meta}>{item.role.replaceAll('_', ' ')}</span>
        {item.delivered && <span className={styles.meta}>{deliveryText(item)}</span>}
        {item.reason !== null && (
          <span className={styles.reason}>
            {item.reason === 'rights_expired' && item.asset.expires_at !== null
              ? t('assets.rightsExpiredAfter', { expires_at: format().date(item.asset.expires_at) })
              : HELD_BACK_LABELS[item.reason]}
          </span>
        )}
        {item.delivered &&
          notes.map(note => (
            <span key={note} className={styles.meta}>
              {note}
            </span>
          ))}
        {item.delivered && item.asset.kind === 'image' && item.alt === null && (
          <span className={styles.reason}>{t('assets.noAltTextInThis')}</span>
        )}
      </div>
    </li>
  );
};

/** What shoppers see on a channel: the assets delivered to it in a locale, and what is held back. */
export const ChannelPreview = ({
  entityId,
  roleLabel,
  readableLocales
}: {
  entityId: string;
  roleLabel: (code: string) => string;
  readableLocales: 'all' | readonly string[];
}) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace));
  const [channelCode, setChannelCode] = useState('');
  const [localeCode, setLocaleCode] = useState('');
  const list = channels.data ?? [];
  const channel = list.find(candidate => candidate.code === channelCode) ?? list[0];
  const localeCodes = (channel?.locale_codes ?? []).filter(
    code => readableLocales === 'all' || readableLocales.includes(code)
  );
  const locale = localeCodes.includes(localeCode) ? localeCode : (localeCodes[0] ?? '');
  const preview = useQuery({
    ...assetPreviewQuery(workspace, entityId, channel?.code ?? '', locale),
    enabled: channel !== undefined && locale !== ''
  });

  if (channels.isPending) return null;
  if (channel === undefined) {
    return <p className={styles.meta}>{t('assets.createAChannelToPreview')}</p>;
  }
  const items = preview.data?.items ?? [];
  const delivered = items.filter(item => item.delivered);
  const held = items.filter(item => !item.delivered);

  return (
    <section aria-label={t('assets.whatShoppersSee')} className={styles.preview}>
      <h2 className={styles.heading}>{t('assets.whatShoppersSee')}</h2>
      <div className={styles.controls}>
        <label className={styles.label}>
          {t('common.channel')}
          <select
            className={styles.select}
            value={channel.code}
            onChange={event => setChannelCode(event.target.value)}
          >
            {list.map(candidate => (
              <option key={candidate.code} value={candidate.code}>
                {candidate.label}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.label}>
          {t('common.locale')}
          <select
            className={styles.select}
            value={locale}
            onChange={event => setLocaleCode(event.target.value)}
            disabled={localeCodes.length === 0}
          >
            {localeCodes.map(code => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
      </div>
      {localeCodes.length === 0 && (
        <p className={styles.meta}>
          {channel.locale_codes.length === 0
            ? t('assets.theChannelHasNoLocales')
            : t('assets.youDoNotHaveAccess')}
        </p>
      )}
      {preview.error && (
        <p className={styles.error} role="alert">
          {errorMessage(preview.error)}
        </p>
      )}
      {preview.data && (
        <>
          {delivered.length === 0 ? (
            <p className={styles.meta}>{t('assets.nothingIsDeliveredToThis')}</p>
          ) : (
            <ul className={styles.list} aria-label={t('assets.delivered')}>
              {delivered.map(item => (
                <Item key={item.link_id} item={item} shown={locale} />
              ))}
            </ul>
          )}
          {held.length > 0 && (
            <>
              <h3 className={styles.heading}>{t('assets.heldBack')}</h3>
              <ul className={styles.list} aria-label={t('assets.heldBack')}>
                {held.map(item => (
                  <Item key={item.link_id} item={item} shown={locale} />
                ))}
              </ul>
            </>
          )}
          {preview.data.rules.length > 0 && (
            <>
              <h3 className={styles.heading}>{t('common.rules')}</h3>
              <ul className={styles.list} aria-label={t('common.rules')}>
                {preview.data.rules.map(result => (
                  <li key={result.rule.id} className={styles.rule} data-passed={result.passed}>
                    <span aria-hidden="true">{result.passed ? '✓' : '✗'}</span>
                    <span>
                      {describeRule(result.rule, roleLabel)}
                      {!result.passed && ` — ${result.message}`}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
};
