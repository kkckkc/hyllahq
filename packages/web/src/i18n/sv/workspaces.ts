import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const workspaces: Translation<typeof en.workspaces> = {
  setup: 'Konfigurera arbetsyta',
  identityStep: 'Steg 1 av 6',
  retrySetup: 'Försök igen',
  setupSteps: 'Konfigurationssteg',
  step_identity: 'Arbetsytans identitet',
  step_locales: 'Språk',
  step_erp_import: 'ERP-import',
  step_data_model: 'Datamodell',
  step_channels: 'Kanaler',
  step_invitations: 'Inbjudningar',
  step_summary: 'Sammanfattning',
  status_pending: 'Återstår',
  status_completed: 'Klart',
  status_skipped: 'Överhoppat',
  addBaseLanguage: 'Lägg till basspråk',
  erpHelp:
    'Använd ett exempel på en export från ditt affärssystem för att ta fram ett förslag på datamodell. Du kan sedan importera poster med den sparade importkällan.',
  openRecordImport: 'Öppna postimport',
  modelHelp:
    'Granska eller skapa entitetstyper och attributgrupper. Öppna modellredigerarna för att konfigurera attribut, familjer och krav.',
  manageChannels: 'Hantera kanaler',
  invitationsHelp: 'Bjud in kollegor via e-post och välj deras roller i arbetsytan.',
  summaryHelp: 'Du kan återvända till valfritt steg här när som helst.',
  finishLater: 'Slutför senare',
  openWorkspace: 'Öppna arbetsyta',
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
