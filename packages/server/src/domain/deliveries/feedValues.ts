export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isEmpty = (value: unknown) =>
  value == null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

/** At least two decimals, as feeds write prices, without rounding what has more. */
export const amountText = (amount: unknown) => {
  const [whole, decimals = ''] = String(amount).split('.');
  return `${whole}.${decimals.padEnd(2, '0')}`;
};

/** A price as a feed writes it: the amount, then the currency. */
export const PRICE = /^\d+(\.\d+)? [A-Z]{3}$/;

export const isWebAddress = (value: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

/** Makes the fields that link to images of the record absolute with the app's URL. */
export const absoluteImages = (
  item: Record<string, unknown>,
  fields: readonly string[],
  images: readonly string[] = [],
  publicAppUrl: string
) => {
  const own = new Set(images);
  const absolute = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(absolute);
    return own.has(value as string) ? `${publicAppUrl}${value as string}` : value;
  };
  for (const field of fields) {
    if (field in item) item[field] = absolute(item[field]);
  }
};
