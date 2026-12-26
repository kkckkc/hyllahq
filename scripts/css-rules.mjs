// Reads the CSS of the user interface, for the checks on it.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const sources = ['packages/web/src', 'packages/components/src'].map(path => join(root, path));

const files = directory =>
  readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.name.endsWith('.css') ? [path] : [];
  });

/** The declarations of each rule; those of a nested rule are not part of the rule around it. */
const rulesOf = code => {
  const css = code.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
  const rules = [];
  const open = [];
  let start = 0;
  const declare = end => {
    const text = css.slice(start, end);
    const colon = text.indexOf(':');
    if (colon < 0) return;
    const at = start + text.search(/\S/);
    open.at(-1)?.push({
      property: text.slice(0, colon).trim(),
      value: text.slice(colon + 1).trim(),
      line: css.slice(0, at).split('\n').length
    });
  };
  for (const { 0: mark, index } of css.matchAll(/[{};]/g)) {
    if (mark === '{') {
      const rule = [];
      rules.push(rule);
      open.push(rule);
    } else {
      declare(index);
      if (mark === '}') open.pop();
    }
    start = index + 1;
  }
  return rules;
};

/** `file:line problem` for each declaration that `problemOf(declaration, rule, file)` objects to. */
export const findProblems = problemOf =>
  sources.flatMap(files).flatMap(path => {
    const file = relative(root, path);
    return rulesOf(readFileSync(path, 'utf8')).flatMap(rule =>
      rule.flatMap(declaration => {
        const problem = problemOf(declaration, rule, file);
        return problem ? [`${file}:${declaration.line} ${problem}`] : [];
      })
    );
  });
