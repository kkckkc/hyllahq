import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const entities: Translation<typeof en.entities> = {
  addAttributes: 'Lägg till attribut',
  clickToRename: 'Klicka för att byta namn',
  newEntityType: 'Ny entitetstyp',
  aDefaultFamilyIsCreated:
    'En standardfamilj skapas tillsammans med typen. Lägg till dess grundgrupper på nästa skärm.',
  nameOf: 'Namn på {{entityType}}',
  custom: 'Egen',
  newFamily: 'Ny familj',
  saveEntityType: 'Spara entitetstypen',
  thisTypeComesFromThe: 'Typen kommer från insticksmodulen {{plugin}} och kan inte ändras.',
  requiredInEveryFamilyPer: 'Obligatoriskt i alla familjer, per kanal',
  everyFamilyIncludesTheAttributes:
    'Alla familjer har attributen i de här grupperna, och kraven som anges här gäller för dem alla.',
  everyFamilyOfTheType:
    'Alla familjer av typen har attributen i grupperna du väljer. Ändringen sparas när du sparar entitetstypen.',
  noEntityTypesYet: 'Inga entitetstyper ännu.',
  thisEntityTypeDoesNot: 'Entitetstypen finns inte.',
  aFamilyAddsGroupsTo:
    'En familj lägger till grupper till entitetstypens grundgrupper, som alltid ingår.',
  thisFamilyDoesNotExist: 'Familjen finns inte.',
  familyOf: 'Familj för {{entityType}}',
  nameOf2: 'Namn på {{family}}',
  default: ' · Standard',
  saveFamily: 'Spara familjen',
  deleteFamily: 'Radera familjen',
  variantLevels: 'Variantnivåer',
  attributesAndRequirements: 'Attribut och krav',
  axis: ' (axel)',
  levelOf: 'Nivå för {{attribute}}',
  root: 'Rot',
  noAttributeGroupsYet: 'Inga attributgrupper ännu.',
  noChannelsYet: 'Inga kanaler ännu.',
  isRequiredIn: '{{attribute}} är obligatoriskt i {{channel}}',
  level1: 'Nivå 1',
  sharedContent: 'Gemensamt innehåll',
  attributes: '{{rootCount}} attribut',
  level: 'Nivå',
  axis2: 'Axel: {{names}}',
  attributes2: 'attribut',
  addLevel: 'Lägg till nivå',
  newLevel: 'Ny nivå',
  theAxesTellTheVariants:
    'Axlarna skiljer varianterna på den här nivån åt, till exempel färg eller storlek. Varje variant har sitt eget värde, och två syskon kan inte ha samma.',
  noAttributeOfTheFamily:
    'Inget av familjens attribut kan vara axel. Axlar kan inte variera med språk eller kanal.',
  removeLevel: 'Ta bort nivån',
  changeTheVariantLevels: 'Ändra variantnivåerna',
  recordsUseTheseLevelsAnd:
    '{{entity_count}} poster använder nivåerna, och ändringen görs på alla på en gång.',
  nothingStoredHasToChange: 'Inget sparat behöver ändras.',
  discardTheValuesThatNo: 'Kasta värdena som inte längre hör till sin nivå',
  applyToRecords: 'Genomför på {{entity_count}} poster',
  setOnLevel: 'Anges på nivå',
  editLevel: 'Redigera nivå {{level}}, {{attributes}}',
  familyAttributesNote:
    'En familj har attributen i grupperna du väljer, utöver dem i entitetstypens grundgrupper. Ändringen sparas när du sparar familjen.'
};
