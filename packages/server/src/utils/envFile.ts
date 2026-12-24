import { parseEnv } from 'node:util';

const linePattern = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/;
const quotedPattern = /^(?:"[^"]*"|'[^']*'|`[^`]*`)\s*(?:#.*)?$/;

/** What is wrong with the part after `=`, or null. */
const valueProblem = (value: string) => {
  if (/^["'`]/.test(value)) {
    return quotedPattern.test(value) ? null : 'the quoted value is not closed on the same line';
  }
  // A comment starts after whitespace; elsewhere `parseEnv` would cut the value short
  return /\S#/.test(value.replace(/(^|\s)#.*$/, ''))
    ? 'a value that contains # must be quoted'
    : null;
};

/**
 * Reads `KEY=value` lines. Stricter than `parseEnv`, which skips lines it does not understand.
 * Errors name the line only: its content may be a secret.
 */
export const parseEnvFile = (text: string): Record<string, string> => {
  const seen = new Set<string>();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    const fail = (problem: string) => new Error(`Line ${index + 1}: ${problem}`);
    const match = linePattern.exec(line);
    if (!match) throw fail('expected KEY=value');
    const [, key, value] = match;
    const problem = valueProblem(value!);
    if (problem !== null) throw fail(problem);
    if (seen.has(key!)) throw fail(`${key} is set more than once`);
    seen.add(key!);
  }
  return Object.fromEntries(
    Object.entries(parseEnv(text)).map(([key, value]) => [key, value ?? ''])
  );
};
