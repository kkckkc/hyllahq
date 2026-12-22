import type { AssetRole, FileMatchResult } from '@hyllahq/api-types/assetLinksContract';
import type { AssetKind } from '@hyllahq/api-types/assetsContract';

/** A file of the bulk dialog with what its name matched. */
export type BulkRow = {
  match: FileMatchResult;
  kind: AssetKind | null;
  /** The role picked, which starts as the one in the name. */
  role: string | null;
  selected: boolean;
};

export type BulkProblem =
  | 'unknown_record'
  | 'ambiguous'
  | 'forbidden'
  | 'unsupported_type'
  | 'choose_role'
  | 'role_not_allowed'
  | 'role_kind_mismatch'
  | 'already_linked'
  | 'single_role_taken';

/** Whether a role can be picked for the row: it has a record and a file an asset may hold. */
export const takesRole = ({ match }: BulkRow) =>
  match.entity_id !== null && match.status !== 'forbidden' && match.status !== 'unsupported_type';

const problemOfOne = (
  row: BulkRow,
  roles: readonly AssetRole[],
  accepted: readonly AssetRole[]
): BulkProblem | null => {
  const { status } = row.match;
  if (status === 'ambiguous' || status === 'forbidden' || status === 'unsupported_type') {
    return status;
  }
  if (row.match.entity_id === null) return 'unknown_record';
  const role = accepted.find(candidate => candidate.code === row.role);
  if (role === undefined) {
    return roles.some(candidate => candidate.code === row.role)
      ? 'role_not_allowed'
      : 'choose_role';
  }
  if (row.kind !== null && !role.kinds.includes(row.kind)) return 'role_kind_mismatch';
  return status === 'already_linked' && row.role === row.match.role ? 'already_linked' : null;
};

/** The rows in the order their files are linked: by record, role, number and name. */
export const linkOrder = (rows: readonly BulkRow[]) =>
  rows
    .map((_, index) => index)
    .sort((a, b) => {
      const x = rows[a]!;
      const y = rows[b]!;
      return (
        (x.match.entity_id ?? '').localeCompare(y.match.entity_id ?? '') ||
        (x.role ?? '').localeCompare(y.role ?? '') ||
        x.match.order - y.match.order ||
        x.match.name.localeCompare(y.match.name)
      );
    });

/**
 * Why each row cannot be linked as it is, or null. In a role with one link per level only the
 * first selected file of a record can be linked. `acceptedBy` gives the roles that the record of a
 * row accepts.
 */
export const bulkProblems = (
  rows: readonly BulkRow[],
  roles: readonly AssetRole[],
  acceptedBy: (row: BulkRow) => readonly AssetRole[] = () => roles
): (BulkProblem | null)[] => {
  const problems = rows.map(row => problemOfOne(row, roles, acceptedBy(row)));
  const single = new Set(roles.filter(role => role.single).map(role => role.code));
  const taken = new Set<string>();
  for (const index of linkOrder(rows)) {
    const row = rows[index]!;
    if (!row.selected || problems[index] !== null || !single.has(row.role!)) continue;
    const slot = `${row.match.entity_id}:${row.role}`;
    if (taken.has(slot)) problems[index] = 'single_role_taken';
    taken.add(slot);
  }
  return problems;
};
