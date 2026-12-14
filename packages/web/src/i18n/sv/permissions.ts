import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const permissions: Translation<typeof en.permissions> = {
  workspace_view: {
    label: 'Gå in i arbetsytan',
    description: 'Se arbetsytan och läsa dess schema och referensdata.'
  },
  data_view: {
    label: 'Visa poster',
    description: 'Läsa poster, deras värden och relationer.'
  },
  data_edit: {
    label: 'Redigera poster',
    description: 'Skapa, ändra och radera poster, värden, relationer och klassificering.'
  },
  data_approve: {
    label: 'Godkänna ändringar',
    description: 'Godkänna eller avslå föreslagna ändringar av värden.'
  },
  schema_edit: {
    label: 'Redigera schemat',
    description:
      'Hantera attribut, entitetstyper, familjer, kategorier, språk, kanaler och kataloger.'
  },
  members_manage: {
    label: 'Hantera medlemmar',
    description: 'Ge användare åtkomst till arbetsytan och hantera roller.'
  },
  audit_view: {
    label: 'Visa granskningsloggen',
    description: 'Läsa vem som ändrade vad och när.'
  }
};
