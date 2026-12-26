import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const modelTransfer: Translation<typeof en.modelTransfer> = {
  moveTheDataModelAnd:
    'Flytta datamodellen och inställningarna till en annan arbetsyta: prova en ändring i en testarbetsyta, exportera den och importera den där den ska användas. Poster, medlemmar och hemligheter följer aldrig med.',
  export: 'Exportera',
  theModelAndSettingsOf: 'Arbetsytans modell och inställningar som en fil.',
  exportModel: 'Exportera modellen',
  modelFileFromAnotherWorkspace: 'Modellfil från en annan arbetsyta',
  imported: 'Importerade {{imported}}.',
  workingOutWhatWouldChange: 'Räknar ut vad som skulle ändras…',
  addedChanged: '{{added}} tillagda, {{changed}} ändrade,',
  removed: '{{removed}} borttagna',
  onlyInThisWorkspace: '{{removed}} finns bara i den här arbetsytan',
  nothingWasImportedAsThe:
    'Inget importerades eftersom utfallet inte är det förhandsvisade. Kontrollera det och försök igen.',
  nothingCanBeImportedUntil: 'Inget kan importeras förrän det här är löst',
  storedValuesThatCannotBe: 'Sparade värden som inte kan behållas',
  removed2: 'Borttaget',
  thisWorkspaceAlreadyMatchesThe: 'Arbetsytan stämmer redan med filen.',
  alsoRemoveWhatIsOnly: 'Ta även bort det som bara finns i den här arbetsytan',
  discardTheValuesThatCannot: 'Kasta värdena som inte kan behållas',
  families: 'Familjer',
  variantLevels: 'Variantnivåer',
  qualityCriteria: 'Kvalitetskriterier',
  ignoredWords: 'Ignorerade ord',
  added: 'Tillagt',
  changed: 'Ändrat',
  onlyHere: 'Bara här',
  criteriaNow: 'Nu:',
  criteriaAfter: 'Efter importen:',
  noCriteria: 'Manuell, utan villkor',
  notJson: 'Filen är inte JSON',
  notAModel: 'Filen är inte en modell exporterad från HyllaHQ'
};
