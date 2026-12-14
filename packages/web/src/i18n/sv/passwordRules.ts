import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const passwordRules: Translation<typeof en.passwordRules> = {
  length: 'Minst {{min}} tecken',
  character: 'En siffra eller ett specialtecken',
  guessable: 'Inte ditt namn, företaget eller ett vanligt lösenord'
};
