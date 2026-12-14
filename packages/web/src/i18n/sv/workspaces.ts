import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const workspaces: Translation<typeof en.workspaces> = {
  createAWorkspace: 'Skapa en arbetsyta',
  aWorkspaceHasItsOwn:
    'En arbetsyta har egna produkter, datamodell, kanaler och medlemmar. Den är tom från början.',
  chooseAWorkspace: 'Välj en arbetsyta',
  signedInAs: 'Inloggad som {{user}}',
  youDontHaveAccessTo:
    'Du har inte åtkomst till någon arbetsyta ännu. Be en administratör för en arbetsyta att lägga till dig.',
  couldNotLoadYourWorkspaces: 'Kunde inte läsa in dina arbetsytor',
  usedInLinks: 'Används i länkar, till exempel [url]. Det kan inte ändras senare.',
  roleAdmin: 'Arbetsyteadmin',
  roleEditor: 'Redaktör',
  roleViewer: 'Läsare',
  roleCustom: 'Egen roll',
  rolePlatformAdmin: 'Plattformsadmin'
};
