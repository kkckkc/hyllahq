/** The text a value is written as in an input, by the type of its attribute. */
export const valueToText = (value: unknown, type: string): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (type === 'number' || type === 'boolean') return String(value);
  return JSON.stringify(value);
};

export type ParsedValue = { ok: true; value: unknown } | { ok: false };

/**
 * The value an input's text stands for. Empty text is no value (`null`), which takes away a value
 * that was set. Types without an input of their own are written as JSON.
 */
export const textToValue = (text: string, type: string): ParsedValue => {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (type === 'text' || type === 'select' || type === 'rich_text') {
    return { ok: true, value: type === 'rich_text' ? text : trimmed };
  }
  if (type === 'number') {
    const number = Number(trimmed.replace(',', '.'));
    return Number.isFinite(number) ? { ok: true, value: number } : { ok: false };
  }
  if (type === 'boolean') {
    return trimmed === 'true' || trimmed === 'false'
      ? { ok: true, value: trimmed === 'true' }
      : { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return { ok: false };
  }
};

export type Draft = Readonly<Record<string, string>>;

export const draftKey = (attributeId: string, locale: string) => `${attributeId}:${locale}`;

/**
 * What to send for a record: the values that are filled in, and those that had a value and were
 * cleared. Text that is no value is left out and reported by key.
 */
export const itemsOf = (
  draft: Draft,
  initial: Draft,
  attributes: readonly { id: string; type: string }[]
) => {
  const items: { attribute_id: string; locale: string; value: unknown }[] = [];
  const invalid: string[] = [];
  const types = new Map(attributes.map(attribute => [attribute.id, attribute.type]));
  for (const [key, text] of Object.entries(draft)) {
    const [attributeId = '', locale = '*'] = key.split(':');
    const parsed = textToValue(text, types.get(attributeId) ?? 'text');
    if (!parsed.ok) {
      invalid.push(key);
    } else if (parsed.value !== null || (initial[key] ?? '') !== '') {
      items.push({ attribute_id: attributeId, locale, value: parsed.value });
    }
  }
  return { items, invalid };
};
