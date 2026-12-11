/** The longest asset name kept; longer names are cut. */
export const MAX_NAME_LENGTH = 255;

/** A file name to keep: no folders, no control characters, not too long; null if nothing is left. */
export const cleanFileName = (name: string): string | null => {
  const base = name.split(/[/\\]/).at(-1) ?? '';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return cleaned === '' ? null : [...cleaned].slice(0, MAX_NAME_LENGTH).join('');
};

/**
 * The file name a `Content-Disposition` header gives, preferring the UTF-8 `filename*` form;
 * null when there is none.
 */
export const fileNameFromDisposition = (header: string | null): string | null => {
  if (header === null) return null;
  const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (extended !== null) {
    try {
      return cleanFileName(decodeURIComponent((extended[2] as string).trim()));
    } catch {
      // Badly encoded; fall back to the plain form
    }
  }
  const quoted = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header);
  if (quoted !== null) return cleanFileName((quoted[1] as string).replace(/\\(.)/g, '$1'));
  const plain = /filename\s*=\s*([^;]+)/i.exec(header);
  return plain === null ? null : cleanFileName((plain[1] as string).trim());
};

/** A `Content-Disposition` header for a download, with an ASCII fallback for old clients. */
export const contentDisposition = (type: 'attachment' | 'inline', name: string) => {
  const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
};
