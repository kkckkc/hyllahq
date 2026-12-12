import type { DatabaseAdapter } from '../../db/database';

/** Images whose hashes differ in at most this many of 64 bits count as near duplicates. */
export const NEAR_DUPLICATE_DISTANCE = 5;

/** The pixels `dHash` reads: grey values of an image scaled to 9 columns by 8 rows. */
export const HASH_WIDTH = 9;
export const HASH_HEIGHT = 8;

/**
 * A 64 bit difference hash as 16 hex digits: each bit says whether a pixel is brighter than the
 * one to its right, in an image scaled down to 9 by 8 grey pixels.
 */
export const dHash = (pixels: Uint8Array): string => {
  let bits = 0n;
  for (let y = 0; y < HASH_HEIGHT; y++) {
    for (let x = 0; x < HASH_WIDTH - 1; x++) {
      const left = pixels[y * HASH_WIDTH + x]!;
      const right = pixels[y * HASH_WIDTH + x + 1]!;
      bits = (bits << 1n) | (left > right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
};

/** How many bits two hashes differ in. */
export const hammingDistance = (a: string, b: string): number => {
  let diff = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (diff > 0n) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
};

export type DuplicateMatch = {
  id: string;
  name: string;
  kind: 'exact' | 'near';
};

/**
 * The asset an upload most likely duplicates: one with the same content, otherwise the image with
 * the most similar hash within `NEAR_DUPLICATE_DISTANCE`. Null when there is none.
 */
export const findDuplicate = async (
  db: DatabaseAdapter,
  workspaceId: string,
  candidate: { sha256: string; phash: string | null; excludeId: string | null }
): Promise<DuplicateMatch | null> => {
  const exact = await db.assets.findAssetBySha256(
    workspaceId,
    candidate.sha256,
    candidate.excludeId
  );
  if (exact !== null) return { ...exact, kind: 'exact' };
  if (candidate.phash === null) return null;
  let best: { id: string; name: string; distance: number } | null = null;
  for (const other of await db.assets.listPhashes(workspaceId, candidate.excludeId)) {
    const distance = hammingDistance(candidate.phash, other.phash);
    if (distance <= NEAR_DUPLICATE_DISTANCE && (best === null || distance < best.distance)) {
      best = { id: other.id, name: other.name, distance };
    }
  }
  return best === null ? null : { id: best.id, name: best.name, kind: 'near' };
};
