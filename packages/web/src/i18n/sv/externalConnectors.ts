import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const externalConnectors: Translation<typeof en.externalConnectors> = {
  title: 'Sandlådekopplingar',
  subtitle:
    'Kopplingar som hämtar eller skickar poster och levereras som JavaScript-paket. De körs i en sandlåda och kan bara anropa värdar du godkänner.',
  add: 'Lägg till koppling',
  none: 'Inga sandlådekopplingar är installerade.',
  connector: 'Koppling',
  version: 'Version',
  hosts: 'Godkända värdar',
  credential: 'Inloggningsuppgift',
  stored: 'Sparad',
  notSet: 'Ingen',
  disabled: 'Avstängd',
  enabled: 'Påslagen',
  translates: 'Översättningstjänst',
  aiProvider: 'AI-leverantör',
  rules: 'Regler',
  notifies: 'Notiser',
  usageTitle: 'AI-användning, senaste 30 dagarna',
  operation: 'Åtgärd',
  calls: 'Anrop',
  tokens: 'Tokens',
  tokensValue: '{{input}} in, {{output}} ut',
  cost: 'Kostnad',
  pull: 'Hämta nu',
  push: 'Skicka nu',
  disable: 'Stäng av',
  enable: 'Slå på',
  remove: 'Ta bort',
  actionsFor: 'Åtgärder för {{connector}}',
  runStarted: 'Körningen av {{connector}} lades i kö.',
  removeTitle: 'Ta bort {{connector}}?',
  removeDescription:
    'Installationen och dess inloggningsuppgift raderas. Uppladdade versioner behålls, och körningar som redan ligger i kö misslyckas.',
  dialogTitle: 'Lägg till en koppling',
  uploadDescription:
    'Klistra in manifestet och paketets källkod. En version fastställs av sitt innehåll och kan inte ändras.',
  installDescription: 'Välj vad arbetsytan låter kopplingen göra.',
  manifest: 'Manifest (JSON)',
  source: 'Källkod',
  upload: 'Ladda upp paket',
  approvedHosts: 'Godkända värdar, en per rad',
  declaredHosts: 'Paketet deklarerar: {{hosts}}',
  credentialHint: 'Skickas som bearer-token till de godkända värdarna. Den kan inte läsas efteråt.',
  invalidManifest: 'Manifestet är inte giltig JSON'
};
