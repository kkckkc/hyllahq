import type { ArchiveReason } from '@hyllahq/api-types/entitiesContract';
import type { ExportedEntity } from '../../variants/flattenExport';

/** How long an archived record is kept before it may be deleted, unless the workspace says. */
export const DEFAULT_DELETE_AFTER_MONTHS = 12;

export type ArchiveDetails = {
  archived_by: string | null;
  reason: ArchiveReason | null;
  note: string | null;
  redirect_url: string | null;
};

export type ArchiveDb = ArchiveDetails & { entity_id: string; archived_at: Date };

/** A record a delivery target has received. */
export type ListingDb = {
  target_id: string;
  entity_id: string;
  root_id: string;
  row: ExportedEntity;
  run_id: string;
  /** The release it was sent with; null for a delivery of live data. */
  release_id: string | null;
  /**
   * The version history position the record was exported at, which updates of the fast path leave
   * as it is; null when it is not known or it was sent with a release.
   */
  history_sequence: number | null;
  /** Of the target and the form it was sent in; null when it is not known. */
  layout: string | null;
  listed_at: Date;
  delisted_at: Date | null;
};

export type ListedLinks = Pick<ListingDb, 'entity_id' | 'root_id'> & {
  links: NonNullable<ExportedEntity['links']>;
};

/** `assets` is null when it is not known which the record was sent with. */
export type ListedAssets = Pick<ListingDb, 'entity_id' | 'root_id'> & {
  assets: NonNullable<ExportedEntity['assets']> | null;
};

export type SentRow = Pick<ListingDb, 'entity_id' | 'root_id' | 'row' | 'history_sequence'> &
  Partial<Pick<ListingDb, 'layout'>>;

/** No method opens a transaction. */
export type ListingsDatabase = {
  /** Lists the rows on the target, also those that were delisted before. */
  record(
    workspaceId: string,
    targetId: string,
    rows: readonly SentRow[],
    runId: string,
    releaseId: string | null,
    at: Date
  ): Promise<void>;
  delist(targetId: string, entityIds: readonly string[], at: Date): Promise<void>;
  /** What the target holds now; with `rootIds`, only of those products. */
  listed(targetId: string, rootIds?: readonly string[]): Promise<ListingDb[]>;
  /** The links in what the target holds now, of the records that have any. */
  listedLinks(targetId: string): Promise<ListedLinks[]>;
  /** The assets in what the target holds now, of every record. */
  listedAssets(targetId: string): Promise<ListedAssets[]>;
  /**
   * Marks what the target holds of other products as no longer matching the criteria of its live
   * delivery, and the rest as matching; null has everything match.
   */
  markUnmatched(targetId: string, matchingRoots: readonly string[] | null): Promise<void>;
  /** Has the next delisting take the records off the target. */
  markForRemoval(targetId: string, entityIds: readonly string[]): Promise<void>;
  /**
   * For when the settings of a target say the same in other words, or null when what was sent in the
   * layout is to be sent again.
   */
  changeLayout(targetId: string, from: string, to: string | null): Promise<void>;
  /**
   * What the target holds of records that are now archived, below an archived one, gone, out of the
   * catalog of the channel or marked to be taken off.
   */
  pending(workspaceId: string, targetId: string): Promise<ListingDb[]>;
  /** Every listing, delisted or not, of records that are, or are variants of, one of the ids. */
  listingsOf(workspaceId: string, ids: readonly string[]): Promise<ListingDb[]>;

  /** Of archived records among the ids. */
  getArchives(workspaceId: string, ids: readonly string[]): Promise<ArchiveDb[]>;
  /** Does nothing for a record that is not archived. */
  setArchiveDetails(workspaceId: string, entityId: string, details: ArchiveDetails): Promise<void>;
  possiblyReleased(workspaceId: string, ids: readonly string[]): Promise<string[]>;

  getDeleteAfterMonths(workspaceId: string): Promise<number>;
  setDeleteAfterMonths(workspaceId: string, months: number): Promise<void>;
};
