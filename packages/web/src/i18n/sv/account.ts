import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const account: Translation<typeof en.account> = {
  eyebrow: 'Ditt konto',
  title: 'Konto',
  subtitle: 'Inställningarna ändrar bara det du ser och de mejl du får.',
  language: 'Gränssnittets språk',
  languageHint: 'Produktinnehållets språk påverkas inte.',
  timeZone: 'Tidszon',
  noSuchTimeZone: 'Ingen sådan tidszon',
  formats: 'Tal- och datumformat',
  notificationsHint:
    'Var du får veta om varje slags händelse i den här arbetsytan. Sparas när du ändrar.',
  menuItem: 'Ditt konto'
};
