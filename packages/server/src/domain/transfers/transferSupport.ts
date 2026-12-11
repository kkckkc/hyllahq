import { randomUUID } from 'node:crypto';
import { type Access, authorize, type Capability, scopeOf } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { narrowToOwner } from '../apiTokens/apiTokens';
import type { JobFileDb, JobFileKind } from '../jobFiles/db/jobFilesDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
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

type TokenGrant = {
  capabilities: string[];
  scope?: {
    catalogs?: string[];
    locales?: string[];
    attributeGroups?: string[];
  };
} | null;

/**
 * What the user who started a run may do in its workspace now, narrowed to the API token's grant
 * if a token started it. A run whose user is gone or deactivated stops for good.
 */
export const runAccess = async (
  db: DatabaseAdapter,
  workspaceId: string | null,
  userId: string | null,
  tokenGrant: TokenGrant
): Promise<{ workspaceId: string; userId: string; access: Access }> => {
  if (workspaceId === null || userId === null) {
    throw new PermanentJobError('The run has no workspace or user');
  }
  const user = await db.auth.getUser(userId);
  if (!user?.is_active) {
    throw new PermanentJobError('The user who started the run is no longer active');
  }
  const owned = toAccess(user, await db.workspaces.listUserGrants(user.id, workspaceId));
  const access =
    tokenGrant === null
      ? owned
      : narrowToOwner(
          {
            capabilities: capabilitiesOf(tokenGrant.capabilities),
            scope: tokenGrant.scope
          },
          owned
        );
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
  if (authorize(access, capability)) {
    return { record: true, value: () => true };
  }
  const catalogs = (await recordCatalogs(db, workspaceId, entityId)) ?? [];
  return {
    /** Whether the record itself is in reach. */
    record: authorize(access, capability, { catalogs }),
    /** Whether a value at the locale (`''` for none) of an attribute in the groups is. */
    value: (locale: string, attributeGroups: readonly string[]) =>
      authorize(access, capability, { catalogs, locale, attributeGroups })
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
