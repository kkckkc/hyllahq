import type { DatabaseAdapter } from '../../db/database';

/**
 * The part of an attribute type that needs the database, so it cannot be in the shared definition.
 * Both report a problem as a message fit for users. The members are methods so that hooks of
 * different configs fit in one registry.
 */
export type ServerAttributeType<Config = unknown> = {
  /** Whether the settings refer to things that exist */
  configProblem?(
    db: DatabaseAdapter,
    workspaceId: string,
    config: Config
  ): Promise<string | undefined>;
  /** Checks what `validate` cannot; the value is canonical and `previous` is what it replaces */
  checkValue?(
    db: DatabaseAdapter,
    workspaceId: string,
    value: unknown,
    config: Config,
    previous: unknown
  ): Promise<string | undefined>;
};

type EntityReferenceConfig = { entity_types: string[]; multiple: boolean };

const entityReference: ServerAttributeType<EntityReferenceConfig> = {
  async configProblem(db, workspaceId, config) {
    for (const code of config.entity_types) {
      if (!(await db.entities.getEntityTypeByCode(workspaceId, code))) {
        return `Entity type '${code}' not found`;
      }
    }
    return undefined;
  },
  // Every referenced entity exists, is of an allowed type and is not newly archived
  async checkValue(db, workspaceId, value, config, previous) {
    const ids = config.multiple ? (value as string[]) : [value as string];
    const before = new Set(Array.isArray(previous) ? previous : [previous]);
    for (const id of ids) {
      const target = await db.entities.getEntity(workspaceId, id);
      if (!target) return `Entity '${id}' not found`;
      const type = await db.entities.getEntityType(workspaceId, target.entity_type_id);
      if (!type || !config.entity_types.includes(type.code)) {
        return `Entities of type '${type?.code ?? 'unknown'}' are not allowed here`;
      }
      if (target.status === 'archived' && !before.has(id)) return `Entity '${id}' is archived`;
    }
    return undefined;
  }
};

const hooks = new Map<string, ServerAttributeType>([
  ['entity_reference', entityReference as ServerAttributeType]
]);

export const findServerAttributeType = (code: string) => hooks.get(code);

export const registerServerAttributeType = <Config>(
  code: string,
  type: ServerAttributeType<Config>
) => {
  hooks.set(code, type as ServerAttributeType);
};
