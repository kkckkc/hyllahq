import { describe, expect, it } from 'vitest';
import type { AssetRenditionDb, ChannelAssetConfigDb } from './db/assetDeliveryDatabase';
import type { AssetLocaleFileDb } from './db/assetsDatabase';
import { type ChannelAsset, renditionSpec, resolveChannelAssets } from './resolveChannelAssets';
import type { ResolvedLink } from './resolveAssets';

type Link = { id: string; entity_id: string; role_code: string; asset_id: string };

const webp = {
  code: 'web',
  format: 'webp' as const,
  max_width: 2000,
  max_height: 2000,
  fit: 'inside' as const,
  quality: 80
};
const config = (overrides: Partial<ChannelAssetConfigDb> = {}): ChannelAssetConfigDb => ({
  channel_code: 'web',
  video: 'file',
  document: 'file',
  renditions: [webp],
  rules: [],
  public_images: false,
  ...overrides
});
const link = (id: string, role: string, assetId: string): ResolvedLink<Link> => ({
  link: { id, entity_id: 'e', role_code: role, asset_id: assetId },
  depth: 0,
  hidden_here: false,
  hidden_above: false,
  effective: true
});
const rendition = (
  assetId: string,
  overrides: Partial<AssetRenditionDb> = {}
): AssetRenditionDb => ({
  workspace_id: 'w',
  asset_id: assetId,
  channel_code: 'web',
  rendition_code: 'web',
  file_key: 'k',
  content_type: 'image/webp',
  width: 1000,
  height: 800,
  size: 10,
  source_sha256: 'sha',
  spec: renditionSpec(webp),
  created_at: new Date(0),
  ...overrides
});
const assets = new Map<string, ChannelAsset>([
  ['img', { id: 'img', kind: 'image' as const, sha256: 'sha', expires_at: null }],
  ['doc', { id: 'doc', kind: 'document' as const, sha256: 'd', expires_at: null }],
  ['vid', { id: 'vid', kind: 'video' as const, sha256: 'v', expires_at: null }]
]);

const run = (
  resolved: ResolvedLink<Link>[],
  extra: Partial<
    Parameters<
      typeof resolveChannelAssets<typeof assets extends Map<string, infer A> ? A : never, Link>
    >[0]
  > = {}
) =>
  resolveChannelAssets({
    channel: 'web',
    locale: 'sv-FI',
    today: '2026-12-12',
    fallbacks: ['sv-SE', 'en'],
    resolved,
    assets,
    linkChannels: new Map(),
    config: config(),
    renditions: [rendition('img')],
    alt: new Map(),
    defaultAlt: new Map(),
    localeFiles: [],
    ...extra
  });

describe('resolveChannelAssets', () => {
  it('delivers an image with its ready renditions', () => {
    const [entry] = run([link('l1', 'main', 'img')]);
    expect(entry).toMatchObject({ delivered: true, reason: null, as: 'renditions' });
    expect(entry?.renditions).toEqual([
      { code: 'web', format: 'webp', width: 1000, height: 800, size: 10, ready: true }
    ]);
  });

  it('holds an image back while a rendition is missing or made from an older file', () => {
    expect(run([link('l1', 'main', 'img')], { renditions: [] })[0]).toMatchObject({
      delivered: false,
      reason: 'rendition_pending'
    });
    expect(
      run([link('l1', 'main', 'img')], {
        renditions: [rendition('img', { source_sha256: 'old' })]
      })[0]?.reason
    ).toBe('rendition_pending');
    expect(
      run([link('l1', 'main', 'img')], { renditions: [rendition('img', { spec: '[]' })] })[0]
        ?.reason
    ).toBe('rendition_pending');
  });

  it('holds back an asset past its last day of use, but not on the day', () => {
    const expiring = (expires_at: string) =>
      new Map([['img', { id: 'img', kind: 'image' as const, sha256: 'sha', expires_at }]]);
    expect(run([link('l1', 'main', 'img')], { assets: expiring('2026-12-11') })[0]).toMatchObject({
      delivered: false,
      reason: 'rights_expired'
    });
    expect(run([link('l1', 'main', 'img')], { assets: expiring('2026-12-12') })[0]).toMatchObject({
      delivered: true,
      reason: null
    });
  });

  it('delivers the file when a channel has no renditions', () => {
    const [entry] = run([link('l1', 'main', 'img')], { config: config({ renditions: [] }) });
    expect(entry).toMatchObject({ delivered: true, as: 'file' });
  });

  it('holds back a link limited to other channels, and delivers one limited to this', () => {
    const resolved = [link('l1', 'safety_information', 'doc')];
    expect(
      run(resolved, { linkChannels: new Map([['l1', new Set(['amazon'])]]) })[0]
    ).toMatchObject({
      delivered: false,
      reason: 'not_in_channel'
    });
    expect(
      run(resolved, { linkChannels: new Map([['l1', new Set(['amazon', 'web'])]]) })[0]?.delivered
    ).toBe(true);
  });

  it('reports hidden and outranked links as held back', () => {
    const hidden = { ...link('l1', 'main', 'img'), hidden_above: true, effective: false };
    const outranked = { ...link('l2', 'main', 'img'), effective: false };
    expect(run([hidden, outranked]).map(entry => entry.reason)).toEqual(['hidden', 'outranked']);
  });

  it('sends documents and videos as the channel says', () => {
    const resolved = [link('l1', 'safety_information', 'doc'), link('l2', 'product_video', 'vid')];
    expect(run(resolved).map(entry => entry.as)).toEqual(['file', 'file']);
    expect(run(resolved, { config: config({ document: 'link' }) }).map(entry => entry.as)).toEqual([
      'link',
      'file'
    ]);
  });

  it('follows the fallback chain for alt text, captions and language versions', () => {
    const file = (purpose: 'caption' | 'version', asset: string, locale: string) =>
      ({ asset_id: asset, purpose, locale }) as AssetLocaleFileDb;
    const entries = run(
      [
        link('l1', 'main', 'img'),
        link('l2', 'safety_information', 'doc'),
        link('l3', 'product_video', 'vid')
      ],
      {
        alt: new Map([['l1', { en: 'A chair', 'sv-SE': 'En stol' }]]),
        localeFiles: [file('version', 'doc', 'en'), file('caption', 'vid', 'sv-FI')]
      }
    );
    expect(entries[0]).toMatchObject({
      alt: 'En stol',
      alt_locale: 'sv-SE',
      alt_source: 'link'
    });
    expect(entries[1]?.version_locale).toBe('en');
    expect(entries[2]?.caption_locale).toBe('sv-FI');
  });

  it('uses the default of the image, locale by locale after the text of the link', () => {
    const entries = run(
      [link('l1', 'main', 'img'), link('l2', 'gallery', 'img'), link('l3', 'certificate', 'doc')],
      {
        alt: new Map<string, Record<string, string>>([
          ['l1', { en: 'My chair' }],
          ['l2', { 'sv-SE': 'Min stol' }]
        ]),
        defaultAlt: new Map<string, Record<string, string>>([
          ['img', { 'sv-SE': 'En stol', en: 'A chair' }],
          ['doc', { en: 'Not an image' }]
        ])
      }
    );
    expect(entries.map(entry => [entry.alt, entry.alt_locale, entry.alt_source])).toEqual([
      ['En stol', 'sv-SE', 'asset'],
      ['Min stol', 'sv-SE', 'link'],
      [null, null, null]
    ]);
  });
});
