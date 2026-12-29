import { type Labelled, type Labels, labelFor } from '@hyllahq/api-types/modelLabels';

/** Where the name is kept in a workspace that has no locales yet. */
const NO_LOCALE = '';

/** The names of an item by locale, to edit; the empty text for one that does not exist yet. */
export const namesOf = (item: Labelled | null): Labels => {
  if (item === null) return {};
  return Object.keys(item.labels).length > 0 ? { ...item.labels } : { [NO_LOCALE]: item.label };
};

/** The name in the model language, which is required and shown where there is no translation. */
export const mainName = (names: Readonly<Labels>, modelLanguage: string | null) =>
  names[modelLanguage ?? NO_LOCALE] ?? '';

export const withName = (names: Readonly<Labels>, locale: string | null, text: string): Labels => ({
  ...names,
  [locale ?? NO_LOCALE]: text
});

/** What the API takes: the name in the model language and, with locales, its translations. */
export const nameInput = (
  names: Readonly<Labels>,
  modelLanguage: string | null
): { label: string; labels?: Labels } => {
  const label = mainName(names, modelLanguage);
  if (modelLanguage === null) return { label };
  const labels = Object.fromEntries(
    Object.entries(names).filter(
      ([locale, text]) => locale !== modelLanguage && locale !== NO_LOCALE && text.trim() !== ''
    )
  );
  return { label, labels };
};

/** Whether the names differ; a blank translation is the same as none. */
export const namesChanged = (before: Readonly<Labels>, after: Readonly<Labels>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].some(locale =>
    nameDiffers(before, after, locale)
  );

export const nameDiffers = (
  before: Readonly<Labels>,
  after: Readonly<Labels>,
  locale: string | null
) => {
  const text = (names: Readonly<Labels>) => names[locale ?? NO_LOCALE] ?? '';
  return text(before) !== text(after) && (text(before) + text(after)).trim() !== '';
};

/** The name being edited as a reader of the locales sees it. */
export const shownName = (
  names: Readonly<Labels>,
  modelLanguage: string | null,
  locales: readonly string[]
) =>
  labelFor(
    {
      label: mainName(names, modelLanguage),
      labels: Object.fromEntries(Object.entries(names).filter(([, text]) => text.trim() !== ''))
    },
    locales
  );
