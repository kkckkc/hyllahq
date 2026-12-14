import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const relations: Translation<typeof en.relations> = {
  noneCheckedAllowsAny: '{{legend}} (inga markerade tillåter alla)',
  newRelationType: 'Ny relationstyp',
  onlyTheNamesChangeTo:
    'Bara namnen kan ändras. Vill du ändra strukturen, radera typen medan den saknar relationer och skapa den på nytt.',
  aRelationTypeLinksTwo:
    'En relationstyp länkar två entiteter i en riktning och kan ha attribut, till exempel ett antal.',
  sourceEndReadsForExample: 'Källsidan heter (till exempel Tillbehör)',
  targetEndReadsForExample: 'Målsidan heter (till exempel Tillbehör till)',
  allowedSources: 'Tillåtna källor',
  allowedTargets: 'Tillåtna mål',
  atMostOneRelationBetween: 'Högst en relation mellan samma två entiteter',
  cannotFormACycleFor: 'Får inte bilda en cykel (för paket och satser)',
  attributesOfEachRelation: 'Attribut för varje relation',
  addAttribute: 'Lägg till attribut',
  attributeName: 'Attributets namn',
  nameForExampleQuantity: 'Namn, till exempel Antal',
  attributeKind: 'Attributets sort',
  wholeNumber: 'Heltal',
  decimal: 'Decimaltal',
  text: 'Text',
  yesOrNo: 'Ja eller nej',
  types_one: '{{count, num}} typ',
  types_other: '{{count, num}} typer',
  noRelationTypesYetCreate:
    'Inga relationstyper ännu. Skapa typer för kopplingar som merförsäljning, tillbehör och ersättare, och för paket och satser vars delar har ett antal.',
  target: 'Mål',
  fieldNeedsName: 'Varje fält behöver ett namn som börjar med en bokstav',
  duplicateField: 'Mer än ett fält heter ”{{name}}”',
  minimumNumber: 'Minimum för ”{{field}}” måste vara ett tal',
  anyEntity: 'Valfri entitet',
  uniquePair: 'Unikt par',
  noCycles: 'Inga cykler'
};
