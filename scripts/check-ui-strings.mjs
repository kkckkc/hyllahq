// Fails on text in the web app that would be shown in English whatever language the user has
// chosen: it belongs in `packages/web/src/i18n` and is shown with `t()`. A line that is not to be
// translated, such as a product name, is marked with an `i18n-ignore` comment on it or above it.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from '@babel/parser';

const root = join(import.meta.dirname, '..');
const sources = join(root, 'packages/web/src');

const files = directory =>
  readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'i18n' ? [] : files(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [path] : [];
  });

/** Attributes and properties whose value is read by people. */
const TEXT_NAMES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-valuetext',
  'caption',
  'confirmLabel',
  'description',
  'detail',
  'empty',
  'eyebrow',
  'heading',
  'help',
  'hint',
  'label',
  'legend',
  'message',
  'note',
  'placeholder',
  'subtitle',
  'summary',
  'title'
]);

/** Attributes whose value is never shown. */
const CODE_NAMES = new Set(['className', 'to', 'href', 'd', 'viewBox', 'accept', 'rel']);

const nameOf = node => node?.name?.name ?? node?.name ?? node?.value;
const hasWords = text => /[A-Za-z]{2,}/.test(text);
/** Starts like a sentence or a label and has more than a code would. */
const isProse = text => /^[“"‘(+]?[A-Z][a-z’']*[ …,.:?!]/.test(text.trim()) && hasWords(text);
const isLabel = text => /^[“"‘(+]?[A-Z][a-z]/.test(text.trim());

const problems = [];

for (const file of files(sources)) {
  const code = readFileSync(file, 'utf8');
  const lines = code.split('\n');
  const ignored = line => [line - 1, line - 2].some(at => lines[at]?.includes('i18n-ignore'));
  const report = (node, text) => {
    const { line } = node.loc.start;
    if (!ignored(line)) {
      problems.push(`${relative(root, file)}:${line} ${text.trim().replace(/\s+/g, ' ')}`);
    }
  };

  const visit = (node, shown) => {
    if (!node || typeof node.type !== 'string') return;
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ThrowStatement':
        return;
      case 'CallExpression': {
        const callee = node.callee.name ?? node.callee.object?.name;
        if (callee === 't' || callee === 'console') return;
        break;
      }
      case 'JSXElement':
        if (['code', 'style'].includes(nameOf(node.openingElement))) return;
        break;
      case 'JSXText':
        if (hasWords(node.value)) report(node, node.value);
        return;
      case 'JSXAttribute': {
        const name = nameOf(node);
        if (CODE_NAMES.has(name)) return;
        visit(node.value, TEXT_NAMES.has(name));
        return;
      }
      case 'ObjectProperty':
        visit(node.value, TEXT_NAMES.has(nameOf(node.key)));
        return;
      case 'TSLiteralType':
        return;
      case 'StringLiteral':
        if (shown ? isLabel(node.value) : isProse(node.value)) report(node, node.value);
        return;
      case 'TemplateLiteral': {
        const text = node.quasis.map(quasi => quasi.value.cooked).join('…');
        const [first] = node.quasis;
        if (
          shown
            ? hasWords(text) && /[A-Za-z]{2,} |^[A-Z]| [a-z]{2,}/.test(text)
            : isProse(first.value.cooked)
        ) {
          report(node, text);
        }
        for (const expression of node.expressions) visit(expression, false);
        return;
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'loc' || key.endsWith('Comments')) continue;
      // What a comparison is made with is a code, not text
      const inner = node.type === 'BinaryExpression' || key === 'test' ? false : shown;
      if (Array.isArray(child)) for (const item of child) visit(item, inner);
      else visit(child, inner);
    }
  };

  const plugins = file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'];
  visit(parse(code, { sourceType: 'module', plugins }).program, false);
}

if (problems.length > 0) {
  console.error(`Untranslated text in the web app:\n${problems.join('\n')}`);
  process.exit(1);
}
