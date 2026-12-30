import type { ChannelAttributeMapping, ChannelTemplate } from '@hyllahq/api-types/channelsContract';
import type { Rendition } from '@hyllahq/api-types/assetDeliveryContract';
import { FORMAT_LABELS } from '../assets/channelAssetsDraft';
import { t } from '../i18n/i18n';
import { accessLevelLabel } from './passportLabels';

type LocaleLabel = (code: string) => string;

const overrides = (codes: readonly string[], localeLabel: LocaleLabel) =>
  codes.length === 0
    ? []
    : [t('channels.differsIn', { languages: codes.map(localeLabel).join(', ') })];

/** How the values of a mapped attribute are changed for the channel, in words. */
export const mappingWords = (mapping: ChannelAttributeMapping, localeLabel: LocaleLabel) => {
  const { unit, decimals, value_map, locale_value_maps, passport_access } = mapping;
  const replaced = new Set([value_map, ...Object.values(locale_value_maps)].flatMap(Object.keys));
  return [
    ...(unit === null
      ? []
      : [
          decimals === null
            ? t('channels.inUnit', { unit })
            : t('channels.inUnitRounded', { unit, count: decimals })
        ]),
    ...(replaced.size === 0 ? [] : [t('channels.valuesReplaced', { count: replaced.size })]),
    ...overrides(Object.keys(locale_value_maps), localeLabel),
    ...(passport_access === 'public'
      ? []
      : [t('channels.inPassport', { access: accessLevelLabel(passport_access) })])
  ];
};

/** What applies to the text of a template, in words. */
export const templateWords = (
  { limit, locale_templates }: ChannelTemplate,
  localeLabel: LocaleLabel
) => [
  ...(limit === undefined
    ? []
    : [
        limit.unit === 'bytes'
          ? t('channels.atMostBytes', { count: limit.max })
          : t('channels.atMostCharacters', { count: limit.max })
      ]),
  ...overrides(Object.keys(locale_templates), localeLabel)
];

/** An image size, such as “large: JPG, at most 2000 × 2000 px”. */
export const renditionWords = ({ code, format, max_width, max_height }: Rendition) =>
  t('channels.renditionSummary', {
    code,
    format: FORMAT_LABELS[format],
    // As sizes in pixels are written, without a thousands separator
    width: String(max_width),
    height: String(max_height)
  });
