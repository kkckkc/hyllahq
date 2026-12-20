/** A field can follow the publication while it is still as last received. An unknown
 * destination (undefined) is a proposed change, whose availability is checked by the caller.
 */
export const structureChange = (
  current: string | null,
  lastReceived: string | null,
  destination: string | null | undefined,
  known: boolean
): 'change' | 'preserved' | null => {
  if (current === destination) return null;
  return known && current === lastReceived ? 'change' : 'preserved';
};
