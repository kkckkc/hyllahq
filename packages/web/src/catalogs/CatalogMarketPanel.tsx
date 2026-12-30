import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { Button } from '@hyllahq/components/Button';
import styles from '../channels/ChannelOverview.module.css';
import { t } from '../i18n/i18n';
import { countryName } from './countryName';

/** Which market the catalog is for. Its channels follow the languages and currencies. */
export const CatalogMarketPanel = ({
  catalog,
  locales,
  onEdit
}: {
  catalog: Catalog;
  locales: readonly Locale[];
  /** Left out for someone who cannot change it */
  onEdit: (() => void) | undefined;
}) => {
  const labelOf = (code: string) => locales.find(locale => locale.code === code)?.label ?? code;
  return (
    <section aria-labelledby="catalog-market" className={styles.panel}>
      <div className={styles.blockHead}>
        <h2 id="catalog-market">{t('catalogs.market')}</h2>
        {onEdit && (
          <Button variant="outline" tone="neutral" size="sm" onClick={onEdit}>
            {t('catalogs.editMarket')}
          </Button>
        )}
      </div>
      <dl className={styles.facts}>
        <dt>{t('catalogs.country')}</dt>
        <dd>{catalog.country === null ? t('catalogs.notSet') : countryName(catalog.country)}</dd>
        <dt>{t('common.languages')}</dt>
        {catalog.locale_codes.length === 0 && <dd>{t('catalogs.notSet')}</dd>}
        {catalog.locale_codes.length > 0 && (
          <dd>
            {catalog.locale_codes.map(code => {
              const fallback = locales.find(locale => locale.code === code)?.fallback_code;
              return (
                <div key={code}>
                  {fallback
                    ? t('catalogs.languageFallback', {
                        language: labelOf(code),
                        fallback: labelOf(fallback)
                      })
                    : labelOf(code)}
                </div>
              );
            })}
          </dd>
        )}
        <dt>{t('channels.currencies')}</dt>
        <dd>
          {catalog.currency_codes.length === 0
            ? t('catalogs.notSet')
            : catalog.currency_codes.join(', ')}
        </dd>
        <dt>{t('catalogs.sizeSystem')}</dt>
        <dd>{catalog.size_system ?? t('catalogs.notSet')}</dd>
      </dl>
      <p className={styles.note}>{t('catalogs.marketHint')}</p>
    </section>
  );
};
