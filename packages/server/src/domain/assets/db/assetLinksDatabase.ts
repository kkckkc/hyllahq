import type { AssetKind } from './assetsDatabase';

export type AssetRoleDb = {
  workspace_id: string;
  code: string;
  label: string;
  /** The kinds of asset that may have this role. */
  kinds: AssetKind[];
  /** A level has at most one link in a single role, such as the main image. */
  single: boolean;
  /** Where a link of a single role goes when another asset takes its place; null unlinks it. */
  demote_to: string | null;
  /** Linked images need alt text in every locale of the channels to count as complete. */
  alt_required: boolean;
  sort_order: number;
  created_at: Date;
};

export type AssetLinkDb = {
  workspace_id: string;
  id: string;
  entity_id: string;
  asset_id: string;
  role_code: string;
  sort_order: number;
  created_by: string | null;
  created_at: Date;
};

/** The alt text of a link in one locale. */
export type AssetLinkAltDb = {
  workspace_id: string;
  link_id: string;
  locale: string;
  text: string;
  updated_by: string | null;
  updated_at: Date;
};

/** A link with the asset in it. */
export type TypeLinkDb = AssetLinkDb & { asset_name: string; kind: AssetKind };

export type AssetHiddenDb = { entity_id: string; link_id: string };

/**
 * Errors are DatabaseErrors: `unique` for a taken role code or an asset linked twice in the same
 * role on a record, `foreign` for an unknown record, asset or role, for deleting a role that still
 * has links, and for deleting an asset that is still linked.
 */
export type AssetLinksDatabase = {
  listRoles(workspaceId: string): Promise<AssetRoleDb[]>;
  getRole(workspaceId: string, code: string): Promise<AssetRoleDb | null>;
  createRole(role: AssetRoleDb): Promise<void>;
  updateRole(
    role: Pick<
      AssetRoleDb,
      | 'workspace_id'
      | 'code'
      | 'label'
      | 'kinds'
      | 'single'
      | 'demote_to'
      | 'sort_order'
      | 'alt_required'
    >
  ): Promise<void>;
  /** Whether the role existed. Roles that demote to it stop doing so. */
  deleteRole(workspaceId: string, code: string): Promise<boolean>;
  /** The kinds of the assets linked in the role, each once. */
  listKindsInRole(workspaceId: string, code: string): Promise<AssetKind[]>;
  /** Whether any record has more than one link of its own in the role. */
  hasCrowdedLevel(workspaceId: string, code: string): Promise<boolean>;

  getLink(workspaceId: string, id: string): Promise<AssetLinkDb | null>;
  createLink(link: AssetLinkDb): Promise<void>;
  updateLink(
    link: Pick<AssetLinkDb, 'workspace_id' | 'id' | 'role_code' | 'sort_order'>
  ): Promise<void>;
  /** Whether the link existed. Hides of it go with it. */
  deleteLink(workspaceId: string, id: string): Promise<boolean>;
  /** The links on any of the records, by record, then role order and sort order. */
  listLinks(workspaceId: string, entityIds: readonly string[]): Promise<AssetLinkDb[]>;
  /** Points a link at another asset, keeping its record, role, order, alt text and channels. */
  setLinkAsset(workspaceId: string, id: string, assetId: string): Promise<void>;
  /** Moves a link to another record, keeping its id, so that alt text and channels follow. */
  setLinkEntity(workspaceId: string, id: string, entityId: string): Promise<void>;
  /** The links of an asset, for where it is used. */
  listLinksOfAsset(workspaceId: string, assetId: string): Promise<AssetLinkDb[]>;
  /**
   * The links of records of a type whose role and kind of asset are one of the pairs, by record,
   * then role and sort order; `total` ignores paging.
   */
  listLinksOfType(
    workspaceId: string,
    entityTypeId: string,
    pairs: readonly { role: string; kind: AssetKind }[],
    page: { limit: number; offset: number }
  ): Promise<{ items: TypeLinkDb[]; total: number }>;

  /** The alt text of any of the links, by link, then locale. */
  listAlt(workspaceId: string, linkIds: readonly string[]): Promise<AssetLinkAltDb[]>;
  /** Sets the alt text, replacing what the locale had. `foreign` for an unknown link or locale. */
  setAlt(alt: AssetLinkAltDb): Promise<void>;
  /** Whether the locale had alt text. */
  deleteAlt(workspaceId: string, linkId: string, locale: string): Promise<boolean>;

  listHidden(workspaceId: string, entityIds: readonly string[]): Promise<AssetHiddenDb[]>;
  /** The records that hide the link. */
  listHiddenOfLink(workspaceId: string, linkId: string): Promise<AssetHiddenDb[]>;
  /** Does nothing when the link is hidden already. */
  hide(workspaceId: string, entityId: string, linkId: string, at: Date): Promise<void>;
  /** Whether the link was hidden. */
  show(workspaceId: string, entityId: string, linkId: string): Promise<boolean>;
};
