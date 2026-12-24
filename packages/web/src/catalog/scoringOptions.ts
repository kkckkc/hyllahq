import type { Channel } from '@hyllahq/api-types/channelsContract';

/** The channels and locales completeness is scored for, as `channel|locale`, of those readable. */
export const scoringOptions = (
  channels: readonly Pick<Channel, 'code' | 'label' | 'locale_codes'>[],
  readable: 'all' | readonly string[]
) =>
  // Each locale a channel serves is scored on its own; a channel without one is scored as a whole
  channels.flatMap(channel =>
    (channel.locale_codes.length === 0 ? [''] : channel.locale_codes)
      .filter(locale => locale === '' || readable === 'all' || readable.includes(locale))
      .map(locale => ({
        value: `${channel.code}|${locale}`,
        label: locale === '' ? channel.label : `${channel.label} · ${locale}`
      }))
  );
