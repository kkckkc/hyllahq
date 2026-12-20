import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import { t } from '../i18n/i18n';
import { type ContentScope, scopeChoices, scopeId } from './contentScope';
import styles from './EntityDetailPage.module.css';

/** Picks whose content of a record to edit: the shared values, or those of a catalog or channel. */
export const ScopeTabs = ({
  catalogs,
  channels,
  scope,
  onChange
}: {
  catalogs: readonly Pick<Catalog, 'code' | 'label'>[];
  channels: readonly Pick<Channel, 'code' | 'label'>[];
  scope: ContentScope;
  onChange: (scope: ContentScope) => void;
}) => (
  <fieldset aria-label={t('catalog.contentScope')} className={styles.tabs}>
    {scopeChoices(catalogs, channels).map(choice => (
      <button
        key={choice.value}
        type="button"
        aria-pressed={choice.value === scopeId(scope)}
        className={styles.tab}
        onClick={() => onChange(choice.scope)}
      >
        {choice.label}
      </button>
    ))}
  </fieldset>
);
