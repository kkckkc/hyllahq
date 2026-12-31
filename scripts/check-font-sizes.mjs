// Fails on font sizes that are not one of the text roles in packages/components/src/tokens.css.
import { findProblems } from './css-rules.mjs';

const tokens = 'packages/components/src/tokens.css';
const role = /^var\(--font-size(-(title|heading|label|hint|badge|figure))?\)$/;
// The sizes of a control, such as a small button, and of the mark in a checkbox
const controlSize = /^calc\(var\(--(font-size|spacing)\) [-+*] [\d.]+(rem)?\)$/;
const componentVariable = /^var\(--[\w-]+-font-size\)$/;

const problemOf = ({ property, value }, _rule, file) => {
  if (file === tokens && property.startsWith('--font-size')) return;
  if (property.startsWith('--font-size')) {
    return `${property} is only set in ${tokens}`;
  }
  if (property === 'font' && value !== 'inherit') {
    return 'use font-size with a text role, not the font shorthand';
  }
  if (property !== 'font-size' && !property.endsWith('-font-size')) return;
  if (value === 'inherit' || role.test(value)) return;
  if (
    file.startsWith('packages/components/') &&
    (controlSize.test(value) || componentVariable.test(value))
  ) {
    return;
  }
  return `${value} is not a text role; use --font-size or one of --font-size-*`;
};

const problems = findProblems(problemOf);

if (problems.length > 0) {
  console.error(
    `Font sizes outside the scale (see docs/development.md#ui-components):\n${problems.join('\n')}`
  );
  process.exit(1);
}
