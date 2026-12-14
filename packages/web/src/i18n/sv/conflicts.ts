import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const conflicts: Translation<typeof en.conflicts> = {
  by: ' av {{name}}',
  upstreamChangesToValuesSet:
    'Ändringar från källor av värden som angetts för hand. Båda värdena sparas tills du bestämmer vilket som ska gälla.',
  showEveryImport: 'Visa alla importer',
  nothingToReview: 'Inget att granska.',
  noConflictsMatch: 'Inga konflikter matchar.',
  setByHand: 'Angivet för hand',
  upstream: 'Källan',
  useUpstream: 'Använd källans',
  showTheUpstreamValueAnd: 'Visa källans värde och lägg det handangivna åt sidan',
  keepMine: 'Behåll mitt',
  keepTheValueSetBy: 'Behåll det handangivna värdet och avvisa källans tills det ändras igen',
  keepBothAndLetThe: 'Behåll båda och låt attributets företräde avgöra',
  statusOpen: 'Öppen',
  statusAccepted: 'Källan används',
  statusRejected: 'Behållet för hand',
  statusDismissed: 'Avfärdad',
  statusSuperseded: 'Ersatt',
  nowUsing: 'Använder nu värdet från {{source}}',
  keptByHand: 'Behöll det handangivna värdet',
  conflictDismissed: 'Konflikten avfärdad'
};
