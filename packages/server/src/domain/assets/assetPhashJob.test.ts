import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseAdapter } from '../../db/database';
import { createDatabase } from '../../db/factory';
import { bytesOf, streamOf } from '../../storage/fileStorage';
import { createMemoryStorage } from '../../storage/memoryStorage';
import { hashExistingImages } from './assetPhashJob';
import { ASSET_SCOPE } from './assetService';
import type { AssetDb } from './db/assetsDatabase';

let db: DatabaseAdapter;
const storage = createMemoryStorage();

const picture = (svg: string) => sharp(Buffer.from(svg)).png().toBuffer();
const front = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">
  <rect width="400" height="300" fill="#ddd"/><circle cx="120" cy="100" r="70" fill="#222"/>
  <rect x="220" y="140" width="140" height="120" fill="#777"/></svg>`;

const stored = async (name: string, content: Buffer, created: number, sha: string) => {
  const asset: AssetDb = {
    id: randomUUID(),
    workspace_id: 'default',
    kind: 'image',
    name,
    content_type: 'image/png',
    size: content.byteLength,
    sha256: sha,
    file_key: randomUUID(),
    width: 400,
    height: 300,
    duration_ms: null,
    has_thumbnail: false,
    tags: [],
    source: 'uploaded',
    licence: 'unknown',
    licence_holder: null,
    licence_note: null,
    expires_at: null,
    phash: null,
    duplicate_of: null,
    duplicate_kind: null,
    duplicate_dismissed: false,
    created_by: null,
    updated_by: null,
    created_at: new Date(created),
    updated_at: new Date(created)
  };
  await storage.write('default', ASSET_SCOPE, asset.file_key, streamOf(new Uint8Array(content)));
  await db.assets.createAsset(asset);
  return asset;
};

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
});

describe('hashExistingImages', () => {
  it('hashes images and flags the newer of two copies, not both', async () => {
    const content = await picture(front);
    const older = await stored('older.png', content, 1000, 'a'.repeat(64));
    const newer = await stored('newer.png', content, 2000, 'a'.repeat(64));

    expect(await hashExistingImages(db, storage)).toBe(2);

    expect(await db.assets.getAsset('default', older.id)).toMatchObject({
      duplicate_of: null,
      phash: expect.stringMatching(/^[0-9a-f]{16}$/)
    });
    expect(await db.assets.getAsset('default', newer.id)).toMatchObject({
      duplicate_of: older.id,
      duplicate_kind: 'exact'
    });
    // Nothing is left to hash
    expect(await hashExistingImages(db, storage)).toBe(0);
    expect(await bytesOf(await storage.read('default', ASSET_SCOPE, older.file_key))).toEqual(
      new Uint8Array(content)
    );
  });

  it('leaves an image it cannot read without a hash', async () => {
    const broken = await stored('broken.png', Buffer.from('not an image'), 1000, 'b'.repeat(64));

    expect(await hashExistingImages(db, storage)).toBe(0);

    expect((await db.assets.getAsset('default', broken.id))!.phash).toBeNull();
  });
});
