/** A role as file names may name it: by its code or its label. */
export type NamedRole = { code: string; label: string };

export type FileMatch =
  | {
      status: 'matched';
      identifier: string;
      entityId: string;
      /** Null when the name gives no role and there is no default. */
      roleCode: string | null;
      /** The number after the role, which orders the files of one role; 0 without one. */
      order: number;
    }
  | { status: 'unknown_role'; identifier: string; entityId: string }
  | { status: 'unknown_record' | 'ambiguous'; identifier: string };

type Reading = { identifier: string; roleCode: string | null; order: number };

const normalize = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '_');

/** The text before a trailing `-<n>`, and the number. */
const numbered = (text: string) => {
  const match = /^(.+)-(\d{1,4})$/.exec(text);
  return match === null
    ? { rest: text, order: 0 }
    : { rest: match[1] as string, order: Number(match[2]) };
};

const stemOf = (name: string) => name.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();

/**
 * Matches a file name of the form `<identifier>[<separator><role>][-<n>].<ext>` to a record.
 * Identifiers and role codes may hold the separator themselves, so every split is tried against
 * the records there are. A name that can be read as two different records is ambiguous.
 */
export const matchFileName = async (
  name: string,
  options: {
    separator: string;
    roles: readonly NamedRole[];
    defaultRole: string | null;
    findEntityId: (identifier: string) => Promise<string | null>;
  }
): Promise<FileMatch> => {
  const { separator, roles, defaultRole, findEntityId } = options;
  const stem = stemOf(name);
  const codes = new Map<string, string>();
  for (const role of roles) codes.set(normalize(role.label), role.code);
  // A code wins over the label of another role
  for (const role of roles) codes.set(normalize(role.code), role.code);

  const splits: { identifier: string; rest: string }[] = [];
  for (let at = stem.indexOf(separator); at > 0; at = stem.indexOf(separator, at + 1)) {
    splits.push({ identifier: stem.slice(0, at), rest: stem.slice(at + separator.length) });
  }

  const named: Reading[] = splits.flatMap(({ identifier, rest }) => {
    const { rest: role, order } = numbered(rest);
    const roleCode = codes.get(normalize(role));
    return roleCode === undefined ? [] : [{ identifier, roleCode, order }];
  });
  const whole: Reading[] = [{ identifier: stem, roleCode: defaultRole, order: 0 }];
  const trimmed = numbered(stem);
  const counted: Reading[] =
    trimmed.order === 0
      ? []
      : [{ identifier: trimmed.rest, roleCode: defaultRole, order: trimmed.order }];

  const found = async (readings: readonly Reading[]) => {
    for (const reading of readings) {
      const entityId = await findEntityId(reading.identifier);
      if (entityId !== null) return { ...reading, entityId };
    }
    return null;
  };
  const byRole = await found(named);
  const byName = await found(whole);
  if (byRole !== null && byName !== null && byRole.entityId !== byName.entityId) {
    return { status: 'ambiguous', identifier: stem };
  }
  const match = byRole ?? byName ?? (await found(counted));
  if (match !== null) return { status: 'matched', ...match };

  // A record followed by something that is no role
  for (const { identifier } of splits.toReversed()) {
    const entityId = await findEntityId(identifier);
    if (entityId !== null) return { status: 'unknown_role', identifier, entityId };
  }
  return { status: 'unknown_record', identifier: named[0]?.identifier ?? stem };
};
