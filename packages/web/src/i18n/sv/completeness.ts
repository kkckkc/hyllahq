import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const completeness: Translation<typeof en.completeness> = {
  shareOfRequiredValuesFilled: 'Andel ifyllda obligatoriska värden per familj, kanal och språk',
  shareOfRequiredValuesFilledByCategory:
    'Andel ifyllda obligatoriska värden per kategori, kanal och språk',
  completenessByCategoryChannelAnd: 'Fullständighet per kategori, kanal och språk',
  rowsBy: 'Rader',
  byFamily: 'Per familj',
  byCategory: 'Per kategori',
  entityTypeOrFamily: 'entitetstyp eller familj',
  completenessByFamilyChannelAnd: 'Fullständighet per familj, kanal och språk',
  recordsScored: '{{records}} poster bedömda',
  nothingIsRequiredHere: 'Inget krävs här',
  ofRequiredValuesFilledOf:
    '{{where}}: {{score}} % av de obligatoriska värdena ifyllda, {{incomplete}} av {{entities}} poster ofullständiga',
  selectACellToOpen: 'Välj en cell för att öppna de ofullständiga posterna',
  requiredValues: 'Obligatoriska värden',
  requiredValuesHelp:
    'Fullständighet: andelen av värdena som varje kanal kräver som är ifyllda. En fullständig post kan ändå hållas tillbaka från en kanal, till exempel av en regel eller ett dokument som saknas. Fliken Beredskap på posten visar varför.',
  thereAreNoEntityTypes: 'Det finns inga entitetstyper ännu, så det finns inget att bedöma.',
  nothingIsScoredYetMark:
    'Inget bedöms ännu. Markera attribut som obligatoriska för en kanal på entitetstypen eller familjen.',
  ofValuesFilledOfRecords:
    'av värdena ifyllda · {{complete}} av {{entities}} poster helt kompletta',
  under70: 'Under 70 %',
  nothingScored: 'Inget bedöms ännu. Markera attribut som obligatoriska för en kanal på',
  cellSummary:
    '{{channel}} {{locale}}: {{score}} av de obligatoriska värdena ifyllda, {{incomplete}} av {{records}} poster ofullständiga',
  over95: '95 % eller mer',
  from85: '85–94 %',
  from70: '70–84 %'
};
