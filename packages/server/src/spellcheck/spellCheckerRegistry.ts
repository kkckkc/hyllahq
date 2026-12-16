import type { SpellCheckConfig } from '../config';
import { createLanguageToolSpellChecker } from './languageToolSpellChecker';
import { noopSpellChecker } from './noopSpellChecker';
import type { SpellChecker } from './spellChecker';

type Factory = (config: SpellCheckConfig) => SpellChecker;

const factories = new Map<string, Factory>([
  ['none', () => noopSpellChecker],
  ['languagetool', config => createLanguageToolSpellChecker(config.languageTool!)]
]);

const codePattern = /^[a-z][a-z0-9_]*$/;

/** Installs a plugin's checker as `<plugin>.<code>`, and returns that code. */
export const registerSpellChecker = (
  plugin: string,
  code: string,
  create: () => Omit<SpellChecker, 'code'>
) => {
  if (!codePattern.test(plugin) || !codePattern.test(code)) {
    throw new Error(`Invalid spell checker code '${plugin}.${code}'`);
  }
  const full = `${plugin}.${code}`;
  // Delegate rather than spread: a class instance keeps `check` on its prototype and needs its `this`
  factories.set(full, () => {
    const checker = create();
    return { code: full, check: (text, locale, signal) => checker.check(text, locale, signal) };
  });
  return full;
};

/** The configured checker. An unknown one stops the process, rather than checking nothing. */
export const createSpellChecker = (config: SpellCheckConfig): SpellChecker => {
  const factory = factories.get(config.provider);
  if (!factory) {
    throw new Error(
      `Unknown SPELLCHECK_PROVIDER '${config.provider}', expected one of: ${[...factories.keys()].join(', ')}`
    );
  }
  return factory(config);
};
