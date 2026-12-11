import type { HistoryInput } from '../history/historyService';

/** The change to a record's versions when an identifier is added to it or removed. */
export const identifierChange = (
  entityId: string,
  system: string,
  identifier: string,
  removed: boolean
): HistoryInput => ({
  entityId,
  kind: 'identifier',
  targetKey: `${system}|${identifier}`,
  old: removed ? { system, identifier } : null,
  new: removed ? null : { system, identifier }
});
