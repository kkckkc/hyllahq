import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const rules: Translation<typeof en.rules> = {
  title: 'Regler',
  subtitle: 'Sätt standardvärden, och kopiera och härled värden när poster ändras.',
  addRule: 'Lägg till regel',
  newRule: 'Ny regel',
  none: 'Inga regler ännu.',
  dialogDescription: 'Befintliga poster uppdateras i bakgrunden när du sparar.',
  codeHint: 'Gemener, siffror och _. Värden märks som skrivna av rule:kod. Koden kan inte ändras.',
  entityType: 'Entitetstyp',
  families: 'Familjer (ingen vald betyder alla)',
  action: 'Vad den gör',
  kindDefault: 'Sätt ett standardvärde',
  kindCopy: 'Kopiera ett värde',
  kindDerive: 'Bygg text av andra värden',
  target: 'Attribut att skriva',
  locales: 'Språk att skriva',
  channels: 'Kanaler att skriva',
  defaultValue: 'Standardvärde',
  copyFrom: 'Kopiera från',
  fromLocale: 'Från språk',
  fromChannel: 'Från kanal',
  template: 'Mall',
  templateHint: 'Infoga värden med {{codes}}. En del inom [ ] utelämnas när dess värde saknas.',
  when: 'När den skriver',
  modeFillEmpty: 'Bara där inget annat värde finns',
  modeKeepInSync: 'Varje gång källan ändras',
  enabled: 'Aktiverad',
  permissionNote:
    'Regler kopierar värden oavsett vad redaktören får se. Kopiera inte ett begränsat attribut till ett som fler kan läsa.',
  status: 'Status',
  on: 'På',
  off: 'Av',
  delete: 'Ta bort {{name}}',
  deleteWarning: 'De värden som regeln skrivit tas bort från alla poster.',
  sourceRule: 'Regel: {{name}}'
};
