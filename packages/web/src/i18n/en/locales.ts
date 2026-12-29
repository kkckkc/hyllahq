export const locales = {
  addLanguage: 'Add language',
  theCodeCannotChangeTo:
    'The code cannot change. To use another code, delete the locale while nothing uses it and create it again.',
  aLocaleIsALanguage:
    'A locale is a language or regional variant that values can be written in, such as en or sv-SE.',
  codeForExampleSvSe: 'Code (for example sv-SE), permanent once created',
  fallbackTriedWhenThisLocale: 'Fallback, tried when this locale has no value',
  eachLanguageFallsBackAlong:
    'Each language falls back along a chain when a value is missing. The chain is used everywhere: editor, assets, feeds.',
  noLocalesYetAddThe:
    'No locales yet. Add the languages and regions your values are written in, and let each fall back to another, for example sv-FI to sv-SE to en.',
  fallsBackTo: 'Falls back to',
  on: 'On',
  baseLanguage: 'base language',
  enabled: '{{locale}} enabled',
  actionsFor: 'Actions for {{locale}}',
  aLocaleThatAChannel:
    'A locale that a channel, another locale, a value, a member grant or localized asset data still uses cannot be deleted.',
  invalidCode: 'Invalid code',
  reviewTranslations: 'Translations made in the translation queue need approval',
  reviewed: 'needs review',
  modelLanguage: 'model language',
  modelLanguageStaysOn:
    'The names of entity types, families and attributes are in this language, so it cannot be switched off.',
  makeModelLanguage: 'Use as model language',
  makeModelLanguageTitle: 'Use {{locale}} as the model language?',
  makeModelLanguageHint:
    'Names of entity types, families, attribute groups and attributes show in the model language where they have no translation. Names already translated into the new language switch over, and the old names are kept as translations. Names without a translation keep their text, which then counts as the new language.',
  nameRequiredIn: 'Fill in {{locale}} too: it is the model language, and required',
  allLanguages: 'All languages',
  inAllLanguages: '{{field}} in all languages',
  withUnsavedChange: '{{language}}, not saved'
};
