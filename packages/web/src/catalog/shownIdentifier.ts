/**
 * What tells a record apart below its title: its primary identifier, or its id when it has none or
 * the title already is the identifier.
 */
export const shownIdentifier = (record: { id: string; identifier?: string }, title: string) =>
  record.identifier === undefined || record.identifier === title ? record.id : record.identifier;
