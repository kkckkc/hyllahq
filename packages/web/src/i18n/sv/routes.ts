import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const routes: Translation<typeof en.routes> = {
  hyllahq: 'HyllaHQ',
  main: 'Huvudmeny',
  distribution: 'Distribution',
  admin: 'Admin',
  switchWorkspaceCurrent: 'Byt arbetsyta, nuvarande: {{name}}',
  yourWorkspaces: 'Dina arbetsytor',
  workspaceMembers: 'Arbetsytans medlemmar',
  allWorkspaces: 'Alla arbetsytor',
  goodMorning: 'God morgon',
  goodAfternoon: 'God eftermiddag',
  goodEvening: 'God kväll',
  unitUnread: 'olästa',
  unitToApprove: 'att godkänna',
  unitToReview: 'att granska'
};
