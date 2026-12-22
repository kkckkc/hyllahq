import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
import type { StructuralChange } from '@hyllahq/api-types/structuralChangesContract';

/** Why a file cannot be replaced on one record only. */
export type OnlyHereRefusal = 'unsaved' | 'propose' | 'not-used';

export type ReplaceScope = {
  /** Whether others are affected by a new file, so that the user must choose. */
  ask: boolean;
  /** How many records link the asset; those that inherit it are not counted. */
  records: number;
  /** Null when the file can be replaced on this record only. */
  refusal: OnlyHereRefusal | null;
};

/** Decides whether to ask before the file of an asset is replaced, and what can be chosen. */
export const replaceScope = ({
  item,
  usage,
  changes,
  mustPropose
}: {
  item: Pick<EntityAsset, 'entity_id' | 'inherited' | 'effective'>;
  /** The saved links of the asset. */
  usage: { items: readonly { entity_id: string }[]; record_count: number };
  /** The unsaved changes of the record. */
  changes: readonly StructuralChange[];
  mustPropose: boolean;
}): ReplaceScope => {
  // The link itself may not be saved yet
  const saved = usage.items.some(link => link.entity_id === item.entity_id);
  const records = usage.record_count + (saved ? 0 : 1);
  return {
    ask: item.inherited || records > 1,
    records,
    refusal: mustPropose
      ? 'propose'
      : changes.some(change => change.kind.startsWith('asset.'))
        ? 'unsaved'
        : item.inherited && !item.effective
          ? 'not-used'
          : null
  };
};
