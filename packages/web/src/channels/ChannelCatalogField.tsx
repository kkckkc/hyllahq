import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { t } from '../i18n/i18n';
import styles from './ChannelsPage.module.css';

/** The catalog a channel sends from; blank for the whole workspace. */
export const ChannelCatalogField = ({
  value,
  catalogs,
  onChange
}: {
  value: string;
  catalogs: Catalog[];
  onChange: (code: string) => void;
}) =>
  catalogs.length > 0 && (
    <Field>
      <FieldLabel>{t('common.catalog')}</FieldLabel>
      <select
        aria-label={t('common.catalog')}
        className={styles.select}
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        <option value="">{t('channels.nonePublishesTheWholeWorkspace')}</option>
        {catalogs.map(catalog => (
          <option key={catalog.code} value={catalog.code}>
            {catalog.label} ({catalog.code})
          </option>
        ))}
      </select>
    </Field>
  );
