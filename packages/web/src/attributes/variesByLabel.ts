import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';

/** What an attribute's values can differ by; empty when there is one value for everything. */
export const variesByLabel = (attribute: Pick<Attribute, 'localizable' | 'scopable'>) => {
  if (attribute.localizable && attribute.scopable) return t('attributes.variesByLocaleAndChannel');
  if (attribute.localizable) return t('attributes.variesByLocale');
  if (attribute.scopable) return t('attributes.variesByChannel');
  return '';
};
