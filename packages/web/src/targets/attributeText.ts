import type { Fill, RequiredWhen } from '@hyllahq/api-types/formatAttributes';
import { format, t } from '../i18n/i18n';
import type { RowSource } from './formatLayout';

const FILL_TEXTS: Record<Fill, () => string> = {
  record_id: () => t('channels.deliverySourceEntityId'),
  main_image: () => t('targets.fillMainImage'),
  other_images: () => t('targets.fillOtherImages'),
  variant_group: () => t('targets.fillVariantGroup'),
  has_variants: () => t('targets.fillHasVariants'),
  variant_options: () => t('targets.fillVariantOptions'),
  google_category: () => t('targets.fillGoogleCategory'),
  channel_category: () => t('channels.deliverySourceCategoryPath'),
  etim_class: () => t('targets.fillEtimClass'),
  gpc_brick: () => t('targets.fillGpcBrick')
};

const WHEN_TEXTS: Record<RequiredWhen, () => string> = {
  preorder: () => t('targets.whenPreorder'),
  checkout: () => t('targets.whenCheckout'),
  weight: () => t('targets.whenWeight'),
  dimensions: () => t('targets.whenDimensions'),
  etim_features: () => t('targets.whenEtimFeatures')
};

export const whenText = (when: RequiredWhen) => WHEN_TEXTS[when]();

/** What an attribute that nobody chose a source for is sent; null for nothing. */
export const automaticText = (source: RowSource) => {
  switch (source.type) {
    case 'field':
      return source.field.label;
    case 'fill':
      return FILL_TEXTS[source.fill]();
    case 'parts':
      return t('targets.fromParts');
    default:
      return null;
  }
};

/** The sets of attributes of which one is enough, as `price_amount and price_currency, or price`. */
export const optionsText = (options: readonly (readonly string[])[]) =>
  options
    .map(option => format().list([...option]))
    .reduce((first, second) => t('targets.either', { first, second }));
