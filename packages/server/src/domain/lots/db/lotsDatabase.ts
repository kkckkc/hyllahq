import type { LotKind } from '@hyllahq/api-types/lotsContract';

export type LotStatus = 'active' | 'archived';

export type LotDb = {
  id: string;
  workspace_id: string;
  kind: LotKind;
  entity_id: string;
  code: string;
  parent_lot_id: string | null;
  status: LotStatus;
  created_at: Date;
  updated_at: Date;
};

/** `locale` and `channel` are `''` when the value is not scoped by them. */
export type LotValueDb = {
  lot_id: string;
  attribute_id: string;
  locale: string;
  channel: string;
  value: unknown;
  number: number | null;
};

export type LotIdentifierDb = { lot_id: string; system: string; id: string };

export type LotFilter = {
  entity_id?: string;
  kind?: LotKind;
  code?: string;
  status?: LotStatus;
  /** Lots after this id, in id order. */
  after?: string;
  limit: number;
};

/**
 * Batches and serial items of entities. Errors are DatabaseErrors: `unique` for a code or
 * identifier that is taken, `foreign` for an unknown entity, group or attribute, or a lot that
 * others still refer to. Writes run in a transaction.
 */
export type LotsDatabase = {
  /** The attribute groups of each kind that has some. */
  listKindGroups(workspaceId: string): Promise<{ kind: LotKind; group_ids: string[] }[]>;
  setKindGroups(workspaceId: string, kind: LotKind, groupIds: string[]): Promise<void>;
  /** Ids of the attributes in the groups of the kind. */
  listKindAttributeIds(workspaceId: string, kind: LotKind): Promise<string[]>;

  list(workspaceId: string, filter: LotFilter): Promise<LotDb[]>;
  getLot(workspaceId: string, id: string): Promise<LotDb | null>;
  findByCode(
    workspaceId: string,
    entityId: string,
    kind: LotKind,
    code: string
  ): Promise<LotDb | null>;
  findByIdentifier(workspaceId: string, system: string, id: string): Promise<LotDb | null>;
  /** How many lots each kind has under the entity; one indexed count. */
  countForEntity(workspaceId: string, entityId: string): Promise<Record<LotKind, number>>;
  hasChildren(workspaceId: string, id: string): Promise<boolean>;

  createLot(lot: LotDb): Promise<void>;
  updateStatus(workspaceId: string, id: string, status: LotStatus, updatedAt: Date): Promise<void>;
  /** Deletes the lot with its values and identifiers. `foreign` while serial items belong to it. */
  deleteLot(workspaceId: string, id: string): Promise<boolean>;

  listValues(workspaceId: string, lotIds: readonly string[]): Promise<LotValueDb[]>;
  /** When a value of the lots was last written; null when they have none. */
  latestValueUpdate(workspaceId: string, lotIds: readonly string[]): Promise<Date | null>;
  setValue(workspaceId: string, value: LotValueDb, updatedAt: Date): Promise<void>;
  removeValue(
    workspaceId: string,
    lotId: string,
    attributeId: string,
    locale: string,
    channel: string
  ): Promise<void>;

  listIdentifiers(workspaceId: string, lotIds: readonly string[]): Promise<LotIdentifierDb[]>;
  addIdentifier(workspaceId: string, identifier: LotIdentifierDb): Promise<void>;
};
