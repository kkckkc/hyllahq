import { createHash } from 'node:crypto';

export const stableJson = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
  });

export const fingerprint = (value: unknown) =>
  createHash('sha256').update(stableJson(value)).digest('hex');
