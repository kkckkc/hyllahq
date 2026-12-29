import { randomUUID } from 'node:crypto';
import type { EntityStatus } from '@hyllahq/api-types/recordBasics';
import { type Access, scopeOf } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { type ChangeSetHandle, openChangeSet } from '../history/historyService';
import { toStored } from '../values/valuesOrpc';
import { applyCatalogRules, applyRules, setValue, ValueError } from '../values/valueService';
import {
  entityDepth,
  orVariantError,
  parseAxisValues,
  VariantError
} from '../variants/variantTree';
import type { EntityDb } from './db/entitiesDatabase';
import { recordEntityEvent } from './entityAudit';
import { requireRecordRight, rootOf } from '../workspace/recordAccess';

/** A record with no parent, as created by the API or an import. */
export const newRootEntity = (
  workspaceId: string,
  entityTypeId: string,
  familyId: string,
  status: EntityStatus,
  variantDefinitionId: string | null = null
): EntityDb => {
  const now = new Date();
  return {
    id: randomUUID(),
    workspace_id: workspaceId,
    entity_type_id: entityTypeId,
    family_id: familyId,
    parent_id: null,
    variant_definition_id: variantDefinitionId,
    axis_key: null,
    status,
    created_at: now,
    updated_at: now
  };
};

/**
 * Stores a root record in its catalogs and records its creation under the change set. The type,
 * family and catalogs are checked by the caller.
 */
export const insertRootEntity = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet: ChangeSetHandle },
  entity: EntityDb,
  catalogCodes: readonly string[]
) => {
  await tx.entities.createEntity(entity);
  for (const code of catalogCodes) {
    await tx.catalogs.addToCatalog(entity.workspace_id, entity.id, code, entity.created_at);
  }
  await recordEntityEvent(tx, context, 'create', undefined, entity, {
    after: catalogCodes
  });
};

/** The family must belong to the type; the database enforces this too. */
export const requireFamilyOfType = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  familyId: string
) => {
  const family = await db.entities.getFamily(workspace, familyId);
  if (family === null || family.entity_type_id !== entityTypeId) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The family does not belong to the entity type'
    });
  }
  return family;
};

/** A user whose editing is limited to catalogs adds a new record to one of them, and only those. */
export const requireEditableCatalogs = (access: Access, input: { catalog_codes?: string[] }) => {
  const reach = scopeOf(access, 'data.edit');
  if (reach === 'all') return;
  const codes = input.catalog_codes ?? [];
  if (codes.length === 0) {
    throw new ORPCError('FORBIDDEN', {
      message: 'Choose a catalog for the record; you can only add records to some catalogs'
    });
  }
  if (codes.some(code => !reach.includes(code))) {
    throw new ORPCError('FORBIDDEN', {
      message: 'You do not have access to that catalog'
    });
  }
};

/** Who creates a record, as history, the audit log and value provenance record it. */
export type RecordWriter = {
  workspaceId: string;
  actor: string;
  token?: string | null;
  /** The job run that writes */
  job?: string | null;
  source?: string;
  /** The message of the version the writes make */
  message?: string | null;
};

/** A new record as the API describes it; locales, catalogs and channels of values use `*`. */
export type NewRecord = {
  entity_type_id: string;
  family_id?: string | undefined;
  parent_id: string | null;
  variant_definition_id?: string | undefined;
  axis_values: Record<string, unknown>;
  status: EntityStatus;
  catalog_codes: string[];
  values: {
    attribute_id: string;
    locale: string;
    catalog: string;
    channel: string;
    value: unknown;
  }[];
};

/**
 * Checks and stores a new record, root or variant, with its catalogs, axis values and first
 * values, as one version. Every rejected value is reported in `field_errors` and nothing is
 * created. `within` runs in the same transaction and change set once the record is stored, for
 * what the caller adds to it. Access to the catalogs is the caller's to check. Throws ORPCError.
 */
export const createRecord = async (
  db: DatabaseAdapter,
  writer: RecordWriter,
  input: NewRecord,
  within?: (tx: DatabaseAdapter, changeSet: ChangeSetHandle, entity: EntityDb) => Promise<void>,
  access?: Access
): Promise<EntityDb> => {
  const workspace = writer.workspaceId;
  if ((await db.entities.getEntityType(workspace, input.entity_type_id)) === null) {
    throw new ORPCError('NOT_FOUND', { message: 'Entity type not found' });
  }

  let parent: EntityDb | null = null;
  if (input.parent_id !== null) {
    parent = await db.entities.getEntity(workspace, input.parent_id);
    if (parent === null || parent.entity_type_id !== input.entity_type_id) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'The parent must exist and be of the same entity type'
      });
    }
  }

  // A root picks a definition; a variant belongs to the tree of its parent
  let definitionId: string | null = null;
  if (parent === null && input.variant_definition_id !== undefined) {
    const named = await db.variants.getDefinition(workspace, input.variant_definition_id);
    if (named === null)
      throw new ORPCError('NOT_FOUND', {
        message: 'Variant definition not found'
      });
    definitionId = named.id;
  } else if (parent !== null) {
    definitionId = parent.variant_definition_id;
    if (definitionId === null) {
      throw new ORPCError('BAD_REQUEST', {
        message: 'The parent has no variant definition, so it cannot have variants'
      });
    }
  }
  const definition =
    definitionId === null ? null : await db.variants.getDefinition(workspace, definitionId);

  let familyId = input.family_id ?? parent?.family_id ?? definition?.family_id;
  if (familyId === undefined) {
    const fallback = await db.entities.getDefaultFamily(workspace, input.entity_type_id);
    if (fallback === null)
      throw new ORPCError('NOT_FOUND', { message: 'Default family not found' });
    familyId = fallback.id;
  }
  await requireFamilyOfType(db, workspace, input.entity_type_id, familyId);
  if (definition && definition.family_id !== familyId) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'The variant definition belongs to another family'
    });
  }

  const catalogCodes = [...new Set(input.catalog_codes)];
  for (const code of catalogCodes) {
    if ((await db.catalogs.getCatalog(workspace, code)) === null) {
      throw new ORPCError('BAD_REQUEST', {
        message: `Catalog ${code} not found`
      });
    }
  }

  // Every rejected value is reported; throwing rolls the whole create back
  const writeInitialValues = async (
    tx: DatabaseAdapter,
    changeSet: ChangeSetHandle,
    entityId: string
  ) => {
    const fieldErrors: Record<string, string> = {};
    for (const { attribute_id, locale, catalog, channel, value } of input.values) {
      try {
        await setValue(
          tx,
          { ...writer, changeSet },
          {
            entityId,
            attributeId: attribute_id,
            locale: toStored(locale),
            catalog: toStored(catalog),
            channel: toStored(channel),
            source: 'ui'
          },
          value
        );
      } catch (error) {
        if (!(error instanceof ValueError || error instanceof AttributeValueError)) throw error;
        fieldErrors[`${attribute_id}:${locale}:${catalog}:${channel}`] = error.message;
      }
    }
    const messages = Object.values(fieldErrors);
    if (messages.length > 0) {
      throw new ORPCError('BAD_REQUEST', {
        message: messages.join('. '),
        data: { field_errors: fieldErrors }
      });
    }
  };

  const now = new Date();
  const created: EntityDb = {
    id: randomUUID(),
    workspace_id: workspace,
    entity_type_id: input.entity_type_id,
    family_id: familyId,
    parent_id: input.parent_id,
    variant_definition_id: definitionId,
    axis_key: null,
    status: input.status,
    created_at: now,
    updated_at: now
  };
  await orVariantError(
    db.core.transaction(async tx => {
      // The record, its catalogs and its first values are one version
      const changeSet = await openChangeSet(tx, writer);
      const context = { ...writer, changeSet };
      if (parent === null || definition === null) {
        if (Object.keys(input.axis_values).length > 0) {
          throw new VariantError('Only a variant has axis values');
        }
        await insertRootEntity(tx, context, created, catalogCodes);
      } else {
        const depth = (await entityDepth(tx, workspace, parent.id)) + 1;
        const level = definition.levels[depth - 1];
        if (!level) throw new VariantError(`The definition has no level ${depth}`);
        const axes = await parseAxisValues(tx, workspace, level, input.axis_values);
        created.axis_key = axes.key;
        await tx.entities.createEntity(created);
        for (const code of catalogCodes) {
          await tx.catalogs.addToCatalog(workspace, created.id, code, now);
        }
        await recordEntityEvent(tx, context, 'create', undefined, created, { after: catalogCodes });
        for (const [attributeId, value] of axes.values) {
          await setValue(
            tx,
            context,
            { entityId: created.id, attributeId, source: 'ui' },
            value,
            // Axis values name the variant, so they are set whoever owns the attribute
            { allowAxis: true, enforceOwnership: false }
          );
        }
      }
      if (access !== undefined && parent !== null) {
        await requireRecordRight(tx, access, workspace, created.id, 'data.edit', true);
      }
      await writeInitialValues(tx, changeSet, created.id);
      await applyRules(tx, context, created.id);
      // A variant can bring those above it into a catalog
      if (parent !== null) await applyCatalogRules(tx, context, (await rootOf(tx, parent)).id);
      await within?.(tx, changeSet, created);
    })
  );
  return created;
};
