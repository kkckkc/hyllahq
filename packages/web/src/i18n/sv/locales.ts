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
  reviewed: 'kräver granskning'
};
