import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const relations: Translation<typeof en.relations> = {
  new: 'Ny',
  edit: 'Redigera {{type}}',
  nameOnRecords: 'Namn på poster',
  forExampleAccessories: 'Till exempel Tillbehör',
  forExampleAccessoryOf: 'Till exempel Tillbehör till',
  allowedEntityTypes: 'Tillåtna entitetstyper',
  whatEachRelationHolds: 'Det varje relation innehåller, till exempel ett antal.',
  createRelationType: 'Skapa relationstyp',
  doesNotExist: 'Den här relationstypen finns inte.',
  backToRelationTypes: 'Tillbaka till relationstyper',
  noneCheckedAllowsAny: '· inga markerade tillåter alla',
  atMostOneRelationBetween: '· högst en relation mellan samma två poster',
  cannotFormACycleFor: '· en post kan inte innehålla sig själv, för paket och satser',
  newRelationType: 'Ny relationstyp',
  changesHaveToFit: 'Ändringar som befintliga relationer inte följer kan inte sparas.',
  aRelationTypeLinksTwo:
    'En relationstyp länkar två entiteter i en riktning och kan ha attribut, till exempel ett antal.',
  addAttribute: 'Lägg till attribut',
  newAttribute: 'Nytt attribut',
  forExampleQuantity: 'Till exempel Antal',
  savedWithTheType: 'Sparas tillsammans med relationstypen.',
  wholeNumber: 'Heltal',
  decimal: 'Decimaltal',
  text: 'Text',
  yesOrNo: 'Ja eller nej',
  types_one: '{{count, num}} typ',
  types_other: '{{count, num}} typer',
  noRelationTypesYetCreate:
    'Inga relationstyper ännu. Skapa typer för kopplingar som merförsäljning, tillbehör och ersättare, och för paket och satser vars delar har ett antal.',
  target: 'Mål',
  duplicateField: 'Ett annat attribut har koden ”{{name}}”',
  minimumNumber: 'Minimum för ”{{field}}” måste vara ett tal',
  anyEntity: 'Valfri entitet',
  uniquePair: 'Unikt par',
  noCycles: 'Inga cykler'
};
