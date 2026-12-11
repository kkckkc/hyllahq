const MAX_SYSTEM = 64;
const MAX_IDENTIFIER = 256;

/** The trimmed identifier, or the reason it cannot be saved. */
export const checkIdentifier = (
  draft: { system: string; identifier: string },
  existing: { system: string; id: string }[],
  /** The identifier being edited, which may keep its own place */
  editing?: { system: string; id: string }
): { ok: true; system: string; identifier: string } | { ok: false; message: string } => {
  const system = draft.system.trim();
  const identifier = draft.identifier.trim();
  if (system === '') return { ok: false, message: 'Enter the system, for example gtin' };
  if (identifier === '') return { ok: false, message: 'Enter the identifier' };
  if (system.length > MAX_SYSTEM) {
    return {
      ok: false,
      message: `The system can be at most ${MAX_SYSTEM} characters`
    };
  }
  if (identifier.length > MAX_IDENTIFIER) {
    return {
      ok: false,
      message: `The identifier can be at most ${MAX_IDENTIFIER} characters`
    };
  }
  const same = (item: { system: string; id: string }) =>
    item.system === system && item.id === identifier;
  if (existing.some(item => same(item) && item !== editing)) {
    return { ok: false, message: 'The record already has this identifier' };
  }
  return { ok: true, system, identifier };
};
