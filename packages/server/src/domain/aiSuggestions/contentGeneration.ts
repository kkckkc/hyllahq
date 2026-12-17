import type { ContentGeneration, ContentKind } from '@hyllahq/api-types/channelsContract';
import { SuggestionFailedError } from './suggestionService';

export const contentInstructions = (
  generation: ContentGeneration,
  kind: ContentKind,
  additional: string | null
) => {
  const target = generation[kind]!;
  return [
    additional,
    generation.tone.trim() ? `Channel tone of voice: ${generation.tone}` : null,
    `Write a product ${kind === 'bullets' ? 'list of selling points' : kind} in plain text, with at most ${target.max_length} characters.`,
    kind === 'title' ? 'Use a single line.' : null,
    kind === 'bullets' && generation.bullets
      ? `Use one bullet per line starting with "- ", up to ${generation.bullets.max_bullets} bullets, each at most ${generation.bullets.max_bullet_length} characters excluding the prefix.`
      : null,
    'Use only facts supported by the record.'
  ]
    .filter(Boolean)
    .join('\n');
};

const escapeMarkup = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Validate channel limits independently of the attribute's own validation settings. */
export const contentValue = (
  generation: ContentGeneration,
  kind: ContentKind,
  raw: unknown,
  rich: boolean
) => {
  const target = generation[kind]!;
  if (typeof raw !== 'string' || raw.trim() === '')
    throw new SuggestionFailedError('The model gave no content');
  const value = raw.trim();
  if (kind === 'bullets' && generation.bullets) {
    const lines = value
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    const bullets = lines.map(line => line.replace(/^[-*•]\s+/, '').trim());
    if (lines.some(line => !/^[-*•]\s+/.test(line)) || bullets.some(bullet => !bullet)) {
      throw new SuggestionFailedError('The model did not return a bullet list');
    }
    if (
      bullets.length > generation.bullets.max_bullets ||
      bullets.some(bullet => bullet.length > generation.bullets!.max_bullet_length) ||
      bullets.join('\n').length > target.max_length
    ) {
      throw new SuggestionFailedError('The generated bullets exceed the channel limits');
    }
    return `<ul>${bullets.map(bullet => `<li>${escapeMarkup(bullet)}</li>`).join('')}</ul>`;
  }
  if (value.length > target.max_length)
    throw new SuggestionFailedError('The generated content exceeds the channel length limit');
  if (kind === 'title' && /[\r\n]/.test(value))
    throw new SuggestionFailedError('The generated title must be one line');
  return rich
    ? value
        .split(/\r?\n/)
        .map(line => `<p>${escapeMarkup(line)}</p>`)
        .join('')
    : value;
};
