import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const users: Translation<typeof en.users> = {
  newPasswordFor: 'Nytt lösenord för {{name}}',
  youStaySignedInHere: 'Du förblir inloggad här. Andra enheter loggas ut.',
  theUserIsSignedOut: 'Användaren loggas ut överallt och loggar in igen med det nya lösenordet.',
  currentPassword: 'Nuvarande lösenord',
  repeatTheNewPassword: 'Upprepa det nya lösenordet',
  thePasswordsDoNotMatch: 'Lösenorden stämmer inte överens',
  newUser: 'Ny användare',
  theUsernameCannotChange: 'Användarnamnet kan inte ändras.',
  theUserSignsInWith:
    'Användaren loggar in med det här användarnamnet och lösenordet och kan byta lösenord senare.',
  username: 'Användarnamn',
  platformAdministratorFullAccessTo:
    'Plattformsadministratör (full åtkomst till alla arbetsytor och till användare)',
  usersAreNotManagedHere:
    'Användare hanteras inte här. Fråga en administratör eller använd er identitetsleverantör.',
  users2_one: '{{count, num}} användare',
  users2_other: '{{count, num}} användare',
  platformAdmin: 'Plattformsadmin',
  deactivated: 'Inaktiverad',
  setPassword: 'Ange lösenord',
  activate: 'Aktivera'
};
