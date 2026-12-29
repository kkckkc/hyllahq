import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { RulePreview } from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';

/** The languages and channels a rule is for. */
export type RuleScopes = { locales: string[]; channels: string[] };

export type Named = { code: string; label: string };

/** What a new rule is for: every language in use and every channel there is now. */
export const startingScopes = (
  locales: readonly { code: string; enabled: boolean }[],
  channels: readonly { code: string }[]
): RuleScopes => ({
  locales: locales.filter(({ enabled }) => enabled).map(({ code }) => code),
  channels: channels.map(({ code }) => code)
});

/** The label of a language or channel, or its code when it is gone. */
export const labelOf = (items: readonly Named[] | undefined, code: string) =>
  items?.find(item => item.code === code)?.label ?? code;

/** What to choose from, with those chosen that no longer exist, so that they can be taken away. */
export const scopeItems = (items: readonly Named[], chosen: readonly string[]) =>
  [...new Set([...items.map(({ code }) => code), ...chosen])].map(code => ({
    value: code,
    label: labelOf(items, code)
  }));

/** How the conditions on the attributes with these ids are read by a rule that writes the target. */
export const conditionReads = (
  ids: readonly (string | undefined)[],
  target: Attribute | undefined,
  attributes: readonly Attribute[]
) => {
  const asked = attributes.filter(({ id }) => ids.includes(id));
  return {
    byLocale: asked.filter(({ localizable }) => localizable),
    byChannel: asked.filter(({ scopable }) => scopable),
    /** Those with one value, whatever language and channel the rule runs for */
    fixed: asked.filter(({ localizable, scopable }) => !localizable && !scopable),
    /** Those that cannot be read, as the target names no language or channel to read them in */
    unreadable: asked.filter(
      ({ localizable, scopable }) =>
        target !== undefined &&
        ((localizable && !target.localizable) || (scopable && !target.scopable))
    )
  };
};

type Place = { locale: string; channel: string; catalog: string };

const placeKey = ({ locale, channel, catalog }: Place) => `${locale}|${channel}|${catalog}`;

/** The languages with the channels or catalogs in which the rule writes at least one of its attributes. */
export const placesWritten = (
  { locales, channels, catalogs = [] }: RuleScopes & { catalogs?: string[] | undefined },
  written: readonly Pick<Attribute, 'localizable' | 'scopable'>[]
): Place[] => [
  ...new Map(
    written
      .flatMap(({ localizable, scopable }) =>
        (localizable ? locales : [unscoped]).flatMap(locale =>
          (!scopable
            ? [{ channel: unscoped, catalog: unscoped }]
            : catalogs.length > 0
              ? catalogs.map(catalog => ({ channel: unscoped, catalog }))
              : channels.map(channel => ({ channel, catalog: unscoped }))
          ).map(scope => ({ locale, ...scope }))
        )
      )
      .map(place => [placeKey(place), place])
  ).values()
];

/** Those of the places in which a preview changed and reported nothing. */
export const placesWithoutResult = (
  places: readonly Place[],
  records: readonly Pick<RulePreview['records'][number], 'changes' | 'errors'>[]
): Place[] => {
  const found = new Set(
    records.flatMap(({ changes, errors }) => [...changes, ...errors].map(placeKey))
  );
  return places.filter(place => !found.has(placeKey(place)));
};

/** The labels of a place, leaving out what the attribute does not vary by. */
export const placeLabels = (
  { locale, channel, catalog }: Place,
  locales: readonly Named[] | undefined,
  channels: readonly Named[] | undefined,
  catalogs: readonly Named[] | undefined
) => [
  ...(locale === unscoped ? [] : [labelOf(locales, locale)]),
  ...(channel === unscoped ? [] : [labelOf(channels, channel)]),
  ...(catalog === unscoped ? [] : [labelOf(catalogs, catalog)])
];
