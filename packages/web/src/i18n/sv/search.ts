import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const search: Translation<typeof en.search> = {
  searchAllRecordsFor: 'Sök i alla {{toLocaleLowerCase}}poster efter ”{{text}}”',
  settings: 'Inställningar › {{page}}',
  goTo: 'Gå till',
  recordLists: 'Postlistor',
  searchRecordsViewsSettingsOr: 'Sök poster, vyer, inställningar eller åtgärder…',
  searchesAllLanguages: 'Söker på alla språk',
  new: 'Ny {{toLocaleLowerCase}}',
  bulkEdit: 'Massredigera {{toLocaleLowerCase}}',
  newWorkspace: 'Ny arbetsyta',
  switchTo: 'Byt till {{other}}',
  keywordsCreate: 'skapa lägg till',
  keywordsGrid: 'rutnät kalkylblad',
  keywordsWorkspace: 'arbetsyta',
  keywordsAppearance: 'utseende läge tema',
  keywordsSignOut: 'logga ut',
  useTheme_light: 'Använd ljust tema',
  useTheme_dark: 'Använd mörkt tema',
  useTheme_system: 'Använd systemets tema',
  variantOf: '{{type}}variant',
  yourView: 'din vy',
  byOwner: 'av {{owner}}',
  keywordsList: 'poster lista',
  searchFailed: 'Sökningen efter poster misslyckades. Försök igen.',
  searching: 'Söker poster…',
  typeAtLeast: 'Skriv minst {{min}} tecken för att söka poster.',
  noMatches: 'Inga träffar. Prova ett SKU, ett GTIN eller en del av ett namn.',
  moreMatch: 'Fler poster matchar. Fortsätt skriva för att begränsa dem.'
};
