// Fails on danger colours that are used where they cannot be read. Danger text has its own token,
// `--color-danger-text`; `--color-danger-fg` is only for text on `--color-danger-bg`.
import { findProblems } from './css-rules.mjs';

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

const problems = findProblems(problemOf);

if (problems.length > 0) {
  console.error(`Danger colours that may be unreadable:\n${problems.join('\n')}`);
  process.exit(1);
}
