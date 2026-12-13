import type { SpellChecker } from './spellChecker';

/** Used when no spell checker is configured: no language is checked. */
export const noopSpellChecker: SpellChecker = {
  code: 'none',
  check: async () => ({ status: 'unsupported' })
};
