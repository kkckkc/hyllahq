export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 1024;

/** Words that make a password guessable, wherever in it they are. */
const COMMON_WORDS = [
  'password',
  'passw0rd',
  '1234',
  'qwerty',
  'letmein',
  'welcome',
  'changeme',
  'iloveyou',
  'hyllahq'
];

/** Parts of a name shorter than this match too many passwords to be refused. */
const MIN_PERSONAL_WORD_LENGTH = 4;

export type PasswordRule = 'length' | 'character' | 'guessable';

export const passwordRuleLabels: Record<PasswordRule, string> = {
  length: `At least ${MIN_PASSWORD_LENGTH} characters`,
  character: 'A number or symbol',
  guessable: 'Not your name, the company or a common password'
};

export const passwordRules = Object.keys(passwordRuleLabels) as PasswordRule[];

const personalWords = (values: readonly (string | null | undefined)[]) =>
  values
    .flatMap(value => (value ?? '').split('@')[0]!.split(/[^\p{L}\p{N}]+/u))
    .filter(word => word.length >= MIN_PERSONAL_WORD_LENGTH)
    .map(word => word.toLowerCase());

/**
 * The rules a password does not meet, empty when it is acceptable. `personal` are the values it
 * must not contain: names, the username, the email address (its local part counts) and the
 * workspace name.
 */
export const unmetPasswordRules = (
  password: string,
  personal: readonly (string | null | undefined)[] = []
): PasswordRule[] => {
  const lower = password.toLowerCase();
  const unmet: PasswordRule[] = [];
  if (password.length < MIN_PASSWORD_LENGTH) unmet.push('length');
  if (!/[^\p{L}]/u.test(password)) unmet.push('character');
  if ([...COMMON_WORDS, ...personalWords(personal)].some(word => lower.includes(word))) {
    unmet.push('guessable');
  }
  return unmet;
};

export const passwordProblem = (unmet: readonly PasswordRule[]) =>
  `The password does not meet these rules: ${unmet.map(rule => passwordRuleLabels[rule]).join('; ')}`;
