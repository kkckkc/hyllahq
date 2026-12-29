import { z } from 'zod';
import { localeCodeSchema } from './localesContract';
import type { Preferences } from './preferences';

/** Texts by locale code. */
export type Labels = Record<string, string>;

/** A named part of the data model. Without locales in the workspace there are no `labels`. */
export type Labelled = { label: string; labels: Readonly<Labels> };

export const modelLabelsSchema = z
  .record(z.string(), z.string())
  .describe(
    'The name by locale, with that of the model language, which is also `label`. Empty in a ' +
      'workspace without locales'
  );

export const modelLabelsInputSchema = z
  .record(localeCodeSchema, z.string().max(200))
  .describe(
    'Replaces the translations of the name, by locale; blank ones are dropped. The name in the ' +
      'model language is `label`, and may only be repeated here'
  );

const languageOf = (code: string) => code.toLowerCase().split('-')[0];

/** The locales a reader wants names in, most wanted first: that of their formats says which English. */
export const labelLocalesOf = ({
  ui_language,
  format_locale
}: Pick<Preferences, 'ui_language' | 'format_locale'>) =>
  languageOf(format_locale) === ui_language ? [format_locale, ui_language] : [ui_language];

/**
 * The name in the first of the locales that has one, else in another locale of the first one's
 * language, else in the model language.
 */
export const labelFor = ({ label, labels }: Labelled, locales: readonly string[]) => {
  const exact = locales.find(code => labels[code] !== undefined);
  if (exact !== undefined) return labels[exact]!;
  const wanted = locales[0] === undefined ? undefined : languageOf(locales[0]);
  const related = Object.keys(labels)
    .filter(code => languageOf(code) === wanted)
    .sort()[0];
  return related === undefined ? label : labels[related]!;
};

/**
 * A name whose `label` is in one language, as stored where the model language is another. Here
 * `labels` holds the translations only. Without a translation into the new language, the text stays.
 */
export const relabel = (
  { label, labels }: Labelled,
  from: string | null,
  to: string | null
): { label: string; labels: Labels } => {
  const translated = to === null || from === to ? undefined : labels[to];
  if (translated === undefined) return { label, labels: { ...labels } };
  const { [to!]: _, ...rest } = labels;
  return { label: translated, labels: from === null ? rest : { ...rest, [from]: label } };
};
