import type { ModelDocument, ModelImportReport } from '@hyllahq/api-types/modelTransferContract';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import type { FileStorage } from '../../storage/fileStorage';
import { importModel } from '../modelTransfer/applyModel';
import { exportModel } from '../modelTransfer/exportModel';
import { additiveModel } from './additiveModel';
import type { WorkspacePublicationDb } from './db/workspacePublicationsDatabase';

type Target = {
  db: DatabaseAdapter;
  event: AuthenticatedEvent;
  storage: FileStorage;
  workspace: string;
};

export type SchemaPlan = {
  document: ModelDocument | null;
  mismatched: string[];
  report: Pick<ModelImportReport, 'changes' | 'problems' | 'plan_hash'>;
};

/** The schema of the version applied last, to tell what was removed here since. */
export const previousModel = async (
  db: DatabaseAdapter,
  publication: WorkspacePublicationDb,
  number: number
) => {
  const applied = await db.workspacePublications.appliedVersion(publication.id);
  // The version applied again is not compared with itself: what failed then is tried again
  return applied === null || applied >= number
    ? null
    : db.workspacePublications.getModel(publication.id, applied);
};

/** What a published schema adds here, tried out and rolled back. Nothing here is lost by it. */
export const planSchema = async (
  { db, event, storage, workspace }: Target,
  published: ModelDocument,
  previous: ModelDocument | null
): Promise<SchemaPlan> => {
  const current = await exportModel(db, workspace, { roles: false });
  const { document, changed, mismatched } = additiveModel(current, published, previous);
  if (!changed) {
    return { document: null, mismatched, report: { changes: [], problems: [], plan_hash: '' } };
  }
  const report = await importModel({ db, event, storage, workspace, document, remove: false });
  return {
    document,
    mismatched,
    report: {
      ...report,
      changes: report.changes.filter(change => change.action !== 'remove'),
      problems: [
        ...report.problems,
        ...report.value_losses.map(({ section, key, message }) => ({ section, key, message }))
      ]
    }
  };
};
