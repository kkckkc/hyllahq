// Fails on danger colours that are used where they cannot be read. Danger text has its own token,
// `--color-danger-text`; `--color-danger-fg` is only for text on `--color-danger-bg`.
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

const uses = (value, token) => new RegExp(`var\\(\\s*${token}\\s*[,)]`).test(value);

const problemOf = ({ property, value }, rule) => {
  if (uses(value, '--color-danger')) {
    return '--color-danger does not exist; use --color-danger-text for text';
  }
  if (
    (property === 'color' || property === '--button-text') &&
    (uses(value, '--color-danger-bg') || uses(value, '--color-danger-solid'))
  ) {
    return 'use --color-danger-text for text';
  }
  const onDanger = rule.some(
    other =>
      /^background(-color)?$/.test(other.property) && other.value === 'var(--color-danger-bg)'
  );
  if (uses(value, '--color-danger-fg') && !onDanger) {
    return '--color-danger-fg is only for text on --color-danger-bg; use --color-danger-text';
  }
};

const problems = sources.flatMap(files).flatMap(file =>
  rulesOf(readFileSync(file, 'utf8')).flatMap(rule =>
    rule.flatMap(declaration => {
      const problem = problemOf(declaration, rule);
      return problem ? [`${relative(root, file)}:${declaration.line} ${problem}`] : [];
    })
  )
);

if (problems.length > 0) {
  console.error(`Danger colours that may be unreadable:\n${problems.join('\n')}`);
  process.exit(1);
}
