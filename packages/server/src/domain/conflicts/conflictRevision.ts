import { createHash } from 'node:crypto';

const sortKeys = (_key: string, value: unknown) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)))
    : value;

/**
 * Identifies the two values of a conflict as a reviewer saw them: it changes when either does.
 * Object keys are sorted, as databases differ in the order they return them.
 */
export const conflictRevision = (manualValue: unknown, upstreamValue: unknown) =>
  createHash('sha256')
    .update(JSON.stringify([manualValue, upstreamValue], sortKeys))
    .digest('hex');
