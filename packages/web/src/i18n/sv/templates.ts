import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const templates: Translation<typeof en.templates> = {
  unclosedBrace: 'En { är inte avslutad',
  strayBrace: 'En } saknar {',
  badPlaceholder: 'En platshållare måste vara en attributkod, till exempel {brand}',
  badField:
    'En platshållare måste vara ett av kanalens fält, till exempel {brand} eller {{quoted}}',
  badIndex: 'Läs ett värde i en lista som {materials[0]}, och en tabell som {features[0].name}',
  badJoin: 'Sätt ihop värden som {join(materials, features[*].name, ", ")}',
  allOutsideJoin: '[*] kan bara användas i en join',
  unclosedQuote: 'Ett " är inte avslutat',
  unclosedBracket: 'En [ är inte avslutad',
  strayBracket: 'En ] saknar [',
  nestedBracket: 'Valfria delar inom [ ] kan inte nästlas',
  at: '{{problem}} (vid tecken {{position}})',
  inField: '{{field}}: {{problem}}',
  unknown: 'Det finns inget attribut {{code}}',
  noText: 'Attributet {{code}} har ingen text att sätta in i en mall',
  noItems: 'Attributet {{code}} har inte flera värden att välja bland',
  noColumns: 'Attributet {{code}} är ingen tabell och har inga kolumner',
  needsCell:
    'Attributet {{code}} är en tabell; ange en rad och en kolumn, till exempel {{example}}',
  needsColumn: 'Attributet {{code}} är en tabell; ange en kolumn, till exempel {{example}}',
  unknownColumn: 'Attributet {{code}} har ingen kolumn {{column}}',
  fieldUnknown: 'Kanalen har inget fält {{field}}',
  fieldNoText: 'Fältet {{field}} har ingen text att sätta in i en mall',
  fieldNoItems: 'Fältet {{field}} har inte flera värden att välja bland',
  fieldNoColumns: 'Fältet {{field}} är ingen tabell och har inga kolumner',
  fieldNeedsCell:
    'Fältet {{field}} är en tabell; ange en rad och en kolumn, till exempel {{example}}',
  fieldNeedsColumn: 'Fältet {{field}} är en tabell; ange en kolumn, till exempel {{example}}',
  fieldUnknownColumn: 'Fältet {{field}} har ingen kolumn {{column}}',
  listsHint:
    '{{item}} läser ett alternativ i ett flerval och {{cell}} en cell i en tabell, räknat från 0. {{join}} sätter flera värden eller en hel kolumn efter varandra, utan tomma värden och dubbletter.',
  limit: 'Maximal längd',
  limitUnit: 'Räknas i',
  characters: 'Tecken',
  bytes: 'Byte',
  limitHint: 'En längre text kortas efter ett helt ord. Lämna tomt för ingen gräns.',
  limitInvalid: 'Den maximala längden måste vara ett heltal från 1 till {{max}}'
};
