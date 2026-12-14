import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const systemRoles: Translation<typeof en.systemRoles> = {
  workspace_admin: {
    label: 'Arbetsyteadmin',
    description: 'Hanterar schemat, datan och vem som har åtkomst till arbetsytan.'
  },
  editor: {
    label: 'Redaktör',
    description: 'Skapar och redigerar entiteter, värden, relationer och klassificering.'
  },
  viewer: {
    label: 'Läsare',
    description: 'Läser allt i arbetsytan.'
  }
};
