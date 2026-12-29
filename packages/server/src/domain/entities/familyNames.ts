import type { DatabaseAdapter } from '../../db/database';
import type { ModelLabeller } from '../locales/modelLabels';

/** The names of the families of an entity type, by id. */
export const familyNames = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  nameOf: ModelLabeller
) =>
  new Map(
    (await db.entities.listFamilies(workspace, entityTypeId)).map(family => [
      family.id,
      nameOf(family)
    ])
  );
