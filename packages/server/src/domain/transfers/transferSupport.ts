import { loadCatalogOf, type ValueScope } from '../values/valueScope';
import { randomUUID } from 'node:crypto';
import {
  type Access,
  authorize,
  type Capability,
  type Grant,
  narrowToOwner,
  scopeOf
} from '@hyllahq/api-types/permissions';
import type { ImportPayload } from '@hyllahq/api-types/transfersContract';
import type { DatabaseAdapter } from '../../db/database';
import type { JobFileDb, JobFileKind } from '../jobFiles/db/jobFilesDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
import { mustPropose, withProposals } from '../changePolicy/changePolicyService';
import { capabilitiesOf, toAccess } from '../workspace/access';
import { recordCatalogs } from '../workspace/recordAccess';

/** Files are stored in parts of this size. */
export const FILE_PART_BYTES = 1024 * 1024;

/** Stores bytes as a new file, in parts. Call within a transaction. */
export const storeFile = async (
  db: DatabaseAdapter,
  file: {
    workspaceId: string;
    runId: string | null;
    kind: JobFileKind;
    name: string;
  },
  contentType: string,
  bytes: Uint8Array,
  createdBy: string | null
): Promise<JobFileDb> => {
  const stored: JobFileDb = {
    id: randomUUID(),
    workspace_id: file.workspaceId,
    run_id: file.runId,
    kind: file.kind,
    name: file.name,
    content_type: contentType,
    size: 0,
    created_by: createdBy,
    created_at: new Date()
  };
  await db.jobFiles.createFile(stored);
  for (let offset = 0, seq = 1; offset < bytes.byteLength; offset += FILE_PART_BYTES, seq++) {
    await db.jobFiles.appendPart(stored.id, seq, bytes.subarray(offset, offset + FILE_PART_BYTES));
  }
  return { ...stored, size: bytes.byteLength };
};

/** The parts of a file in order. Each is read on its own, so this holds no transaction. */
export async function* readFileParts(
  db: DatabaseAdapter,
  fileId: string
): AsyncGenerator<Uint8Array> {
  for (let seq = 1; ; seq++) {
    const part = await db.jobFiles.readPart(fileId, seq);
    if (part === null) return;
    yield part;
  }
}

/** A whole file, for a download. */
export const readFileBytes = async (db: DatabaseAdapter, fileId: string) => {
  const parts: Uint8Array[] = [];
  for await (const part of readFileParts(db, fileId)) parts.push(part);
  return Buffer.concat(parts);
};

/** A grant as a run's payload stores it. */
export type StoredGrant = NonNullable<ImportPayload['token_grant']>;

export const toRunGrant = (stored: StoredGrant): Grant => ({
  capabilities: capabilitiesOf(stored.capabilities),
  scope: stored.scope
});

/**
 * What the user who started a run may do in its workspace now, narrowed to the run's reach (or,
 * for an older run, to the API token's grant). A run whose user is gone or deactivated stops for
 * good.
 */
export const runAccess = async (
  db: DatabaseAdapter,
  workspaceId: string | null,
  userId: string | null,
  payload: Pick<ImportPayload, 'reach' | 'token_grant'>
): Promise<{ workspaceId: string; userId: string; access: Access }> => {
  if (workspaceId === null || userId === null) {
    throw new PermanentJobError('The run has no workspace or user');
  }
  const user = await db.auth.getUser(userId);
  if (!user?.is_active) {
    throw new PermanentJobError('The user who started the run is no longer active');
  }
  const grants = await db.workspaces.listUserGrants(user.id, workspaceId);
  const owned = await withProposals(db, workspaceId, user.id, grants, toAccess(user, grants));
  const limits = payload.reach ?? (payload.token_grant === null ? null : [payload.token_grant]);
  const access =
    limits === null
      ? owned
      : {
          isAdmin: false,
          grants: limits.flatMap(limit => narrowToOwner(toRunGrant(limit), owned).grants),
          ...(owned.proposals === undefined ? {} : { proposals: owned.proposals })
        };
  return { workspaceId, userId, access };
};

/**
 * Checks a capability on the values of one record, looking up its catalogs once. A user who
 * holds the capability for the whole workspace needs no look-up.
 */
export const recordRights = async (
  db: DatabaseAdapter,
  access: Access,
  workspaceId: string,
  entityId: string,
  capability: Capability
) => {
  // What the change policy has the user propose is out of reach of a direct write
  const proposes = capability === 'data.edit' && access.proposals !== undefined;
  if (authorize(access, capability)) {
    return {
      record: !(proposes && access.proposals?.all),
      value: (_scope?: ValueScope, attributeGroups: readonly string[] = []) =>
        !(proposes && mustPropose(access, attributeGroups)),
      proposes: (_scope?: ValueScope, attributeGroups: readonly string[] = []) =>
        proposes && mustPropose(access, attributeGroups)
    };
  }
  const catalogs = (await recordCatalogs(db, workspaceId, entityId)) ?? [];
  const catalogOf = await loadCatalogOf(db, workspaceId);
  const reaches = (scope: ValueScope, attributeGroups: readonly string[]) =>
    authorize(access, capability, {
      catalogs,
      locale: scope.locale,
      attributeGroups,
      valueCatalog: catalogOf(scope)
    });
  return {
    /** Whether the record itself is in reach. */
    record: !(proposes && access.proposals?.all) && authorize(access, capability, { catalogs }),
    /** Whether a value at the scope of an attribute in the groups is. */
    value: (scope: ValueScope, attributeGroups: readonly string[]) =>
      !(proposes && mustPropose(access, attributeGroups)) && reaches(scope, attributeGroups),
    /** Whether the user may change such a value, but only by proposing it. */
    proposes: (scope: ValueScope, attributeGroups: readonly string[]) =>
      proposes && mustPropose(access, attributeGroups) && reaches(scope, attributeGroups)
  };
};

/** The scope of a value as stored: `''` where the API says `*`. */
export const toStoredScope = (scope: string) => (scope === '*' ? '' : scope);

/**
 * Why the user may not add new records to the catalogs, or null if they may: a user whose editing
 * is limited to catalogs adds records to one of those, and only those.
 */
export const createProblem = (access: Access, catalogCodes: readonly string[]) => {
  const reach = scopeOf(access, 'data.edit');
  if (reach === 'all') return null;
  if (catalogCodes.length === 0) return 'You can only add records to some catalogs';
  const outside = catalogCodes.find(code => !reach.includes(code));
  return outside === undefined ? null : `You do not have access to catalog ${outside}`;
};
