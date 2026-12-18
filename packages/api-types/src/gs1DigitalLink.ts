import { isValidGtin } from './validation';

/** GS1 limits the batch/lot (AI 10) and serial (AI 21) to 20 characters. */
export const MAX_QUALIFIER_LENGTH = 20;

/** A GTIN-8, -12, -13 or -14 as the 14 digits of a Digital Link, or null when it is not valid. */
export const normalizeGtin = (value: string): string | null => {
  const gtin = value.trim();
  return isValidGtin(gtin) ? gtin.padStart(14, '0') : null;
};

const qualifier = (value: string | undefined | null): string | null | undefined => {
  const text = value?.trim();
  if (text === undefined || text === '') return undefined;
  return text.length > MAX_QUALIFIER_LENGTH ? null : text;
};

export type DigitalLinkParts = {
  gtin: string;
  batch?: string | null | undefined;
  serial?: string | null | undefined;
};

/**
 * The path of a GS1 Digital Link, `/01/{gtin}[/10/{batch}][/21/{serial}]`, with the qualifiers in
 * the order of the standard. Null when the GTIN is not valid or a qualifier is too long.
 */
export const digitalLinkPath = ({ gtin, batch, serial }: DigitalLinkParts): string | null => {
  const normalized = normalizeGtin(gtin);
  const lot = qualifier(batch);
  const number = qualifier(serial);
  if (normalized === null || lot === null || number === null) return null;
  return [
    `/01/${normalized}`,
    ...(lot === undefined ? [] : [`/10/${encodeURIComponent(lot)}`]),
    ...(number === undefined ? [] : [`/21/${encodeURIComponent(number)}`])
  ].join('');
};

/** The full link: `base` (no trailing slash needed) followed by the Digital Link path. */
export const buildDigitalLink = (base: string, parts: DigitalLinkParts): string | null => {
  const path = digitalLinkPath(parts);
  return path === null ? null : `${base.replace(/\/+$/, '')}${path}`;
};

/** Reads `/01/{gtin}[/10/{batch}][/21/{serial}]` back into its parts; null when it is not one. */
export const parseDigitalLinkPath = (
  path: string
): { gtin: string; batch?: string; serial?: string } | null => {
  const segments = path.split('/').filter(segment => segment !== '');
  if (segments.length < 2 || segments.length % 2 !== 0) return null;
  const found: Record<string, string> = {};
  for (let index = 0; index < segments.length; index += 2) {
    const key = segments[index]!;
    if ((key !== '01' && key !== '10' && key !== '21') || key in found) return null;
    try {
      found[key] = decodeURIComponent(segments[index + 1]!);
    } catch {
      return null;
    }
  }
  const gtin = normalizeGtin(found['01'] ?? '');
  if (gtin === null) return null;
  const batch = qualifier(found['10']);
  const serial = qualifier(found['21']);
  if (batch === null || serial === null) return null;
  return {
    gtin,
    ...(batch === undefined ? {} : { batch }),
    ...(serial === undefined ? {} : { serial })
  };
};

export const TARGET_PLACEHOLDERS = [
  'gtin',
  'batch',
  'serial',
  'record',
  'workspace',
  'channel'
] as const;

/** Why a target template cannot be used, or null when it can. */
export const targetTemplateProblem = (template: string): string | null => {
  const names = [...template.matchAll(/\{([^{}]*)\}/g)].map(match => match[1]!);
  const unknown = names.find(name => !(TARGET_PLACEHOLDERS as readonly string[]).includes(name));
  if (unknown !== undefined) return `Unknown placeholder {${unknown}}`;
  let url: URL;
  try {
    url = new URL(template.replace(/\{[^{}]*\}/g, 'x'));
  } catch {
    return 'Not a valid URL';
  }
  return url.protocol === 'https:' || url.protocol === 'http:'
    ? null
    : 'The target must be an http or https URL';
};

/** The template with each placeholder replaced by its URL-encoded value (empty when missing). */
export const expandTarget = (
  template: string,
  values: Partial<Record<(typeof TARGET_PLACEHOLDERS)[number], string | null | undefined>>
): string =>
  template.replace(/\{([^{}]*)\}/g, (_, name: string) =>
    encodeURIComponent((values as Record<string, string | null | undefined>)[name] ?? '')
  );
