import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const locales: Translation<typeof en.locales> = {
  addLanguage: 'Lägg till språk',
  theCodeCannotChangeTo:
    'Koden kan inte ändras. Vill du använda en annan kod, radera språket medan inget använder det och skapa det på nytt.',
  aLocaleIsALanguage:
    'Ett språk, eller en regional variant, som värden kan skrivas på, till exempel en eller sv-SE.',
  codeForExampleSvSe: 'Kod (till exempel sv-SE), permanent när den skapats',
  fallbackTriedWhenThisLocale: 'Reservspråk, används när det här språket saknar värde',
  eachLanguageFallsBackAlong:
    'Varje språk går längs en kedja av reservspråk när ett värde saknas. Kedjan används överallt: redigeraren, resurser och flöden.',
  noLocalesYetAddThe:
    'Inga språk ännu. Lägg till språken och regionerna som dina värden skrivs på och låt vart och ett ha ett reservspråk, till exempel sv-FI till sv-SE till en.',
  fallsBackTo: 'Reservspråk',
  on: 'På',
  baseLanguage: 'grundspråk',
  enabled: '{{locale}} aktiverat',
  actionsFor: 'Åtgärder för {{locale}}',
  aLocaleThatAChannel:
    'Ett språk som en kanal, ett annat språk, ett värde, en medlemsbehörighet eller lokaliserade resursdata fortfarande använder kan inte raderas.',
  invalidCode: 'Ogiltig kod',
  reviewTranslations: 'Översättningar i översättningskön måste godkännas',
  reviewed: 'kräver granskning',
  modelLanguage: 'modellspråk',
  modelLanguageStaysOn:
    'Namnen på entitetstyper, familjer och attribut är på det här språket, så det kan inte stängas av.',
  makeModelLanguage: 'Använd som modellspråk',
  makeModelLanguageTitle: 'Använda {{locale}} som modellspråk?',
  makeModelLanguageHint:
    'Namn på entitetstyper, familjer, attributgrupper och attribut visas på modellspråket när de saknar översättning. Namn som redan är översatta till det nya språket byts, och de gamla namnen behålls som översättningar. Namn utan översättning behåller sin text, som då räknas som det nya språket.',
  nameRequiredIn: 'Fyll även i {{locale}}: det är modellspråket och obligatoriskt',
  allLanguages: 'Alla språk',
  inAllLanguages: '{{field}} på alla språk',
  withUnsavedChange: '{{language}}, inte sparat'
};
