import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const members: Translation<typeof en.members> = {
  inviteByEmail: 'Bjud in via e-post',
  theyGetALinkThat:
    'De får en länk som fungerar en gång, i 7 dagar, och går med med de här rollerna när de accepterar.',
  sendInvite: 'Skicka inbjudan',
  invites: 'Inbjudningar',
  invitedBy: 'Inbjuden av',
  resend: 'Skicka igen',
  allCatalogs: 'Alla kataloger',
  allAttributes: 'Alla attribut',
  addUser: 'Lägg till användare',
  rolesAddUpTheUser: 'Roller läggs ihop: användaren får göra allt som någon av rollerna tillåter.',
  findAUserThenChoose:
    'Hitta en användare och välj sedan roller i den här arbetsytan. Användare skapas under Inställningar > Användare.',
  searchByNameUsernameOr: 'Sök på namn, användarnamn eller e-post',
  everyoneIsAlreadyHere: 'Alla är redan här.',
  noMatchingUsers: 'Inga matchande användare.',
  onlyWorkspaceAdministratorsCanManage:
    'Bara arbetsytans administratörer kan hantera vem som har åtkomst.',
  rolesCombineWhatSomeoneCan:
    'Roller kombinerar vad någon får göra med var: attributgrupper, språk och kategorier.',
  addMember: 'Lägg till medlem',
  nobodyHasARoleIn:
    'Ingen har en roll i arbetsytan ännu. Lägg till användare och ge var och en en eller flera roller.',
  member: 'Medlem',
  serviceAccount: 'Tjänstekonto',
  everything: 'Allt',
  actionsFor: 'Åtgärder för {{member}}',
  editRoles: 'Redigera roller',
  theyLoseAccessToThis:
    'De förlorar åtkomsten till arbetsytan. Kontot och åtkomsten till andra arbetsytor påverkas inte.',
  newRole: 'Ny roll',
  aRoleIsASet:
    'En roll är en uppsättning saker som dess medlemmar får göra. Medlemmar kan ha flera roller, och det de får göra läggs ihop.',
  whatEachRoleCanDo: 'Vad varje roll får göra. Ge dem till medlemmar ovan.',
  roles2: '{{total}} roller. ',
  can: 'Får',
  standard: 'Standard',
  actionsFor2: 'Åtgärder för {{role}}',
  aRoleThatUsersStill:
    'En roll som användare fortfarande har kan inte raderas. Ta bort den från dem först.',
  declined: 'Avböjd',
  emailNotSent: 'Meddelandet kunde inte skickas',
  waitingToBeSent: 'Väntar på att skickas',
  onlyCatalogs_one: 'Bara {{count, num}} katalog',
  onlyCatalogs_other: 'Bara {{count, num}} kataloger',
  onlyLocales_one: 'Bara {{count, num}} språk',
  onlyLocales_other: 'Bara {{count, num}} språk',
  onlyAttributeGroups_one: 'Bara {{count, num}} attributgrupp',
  onlyAttributeGroups_other: 'Bara {{count, num}} attributgrupper'
};
