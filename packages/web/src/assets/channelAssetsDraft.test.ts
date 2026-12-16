import { describe, expect, it } from 'vitest';
import {
  type ConfigDraft,
  describeRule,
  freeRenditionCode,
  newRendition,
  parseDraft,
  toDraft
} from './channelAssetsDraft';

const draft = (overrides: Partial<ConfigDraft> = {}): ConfigDraft => ({
  video: 'file',
  document: 'file',
  public_images: false,
  renditions: [],
  rules: [],
  ...overrides
});

describe('parseDraft', () => {
  it('turns what was typed into a configuration', () => {
    const row = { ...newRendition([]), code: 'web', max_width: '2000', max_height: '1500' };
    const parsed = parseDraft(
      draft({
        document: 'link',
        renditions: [row],
        rules: [{ id: 'r', type: 'min_count', role: 'gallery', count: '3' }]
      })
    );
    expect(parsed).toEqual({
      ok: true,
      config: {
        video: 'file',
        document: 'link',
        renditions: [
          {
            code: 'web',
            format: 'webp',
            max_width: 2000,
            max_height: 1500,
            fit: 'inside',
            quality: 80
          }
        ],
        rules: [{ id: 'r', type: 'min_count', role: 'gallery', count: 3 }],
        public_images: false
      }
    });
  });

  it('round trips a saved configuration', () => {
    const config = {
      channel: 'web',
      video: 'link' as const,
      document: 'file' as const,
      renditions: [
        {
          code: 'tile',
          format: 'jpg' as const,
          max_width: 1200,
          max_height: 1200,
          fit: 'cover' as const,
          quality: 90
        }
      ],
      rules: [{ id: 'w', type: 'white_background' as const, role: 'main', count: null }],
      public_images: true
    };
    const { channel: _, ...saved } = config;
    expect(parseDraft(toDraft(config))).toEqual({ ok: true, config: saved });
  });

  it('refuses sizes, qualities, codes and counts that do not fit', () => {
    const row = newRendition([]);
    const problem = (overrides: Partial<typeof row>) => {
      const parsed = parseDraft(draft({ renditions: [{ ...row, ...overrides }] }));
      return parsed.ok ? null : parsed.problem;
    };
    expect(problem({ max_width: '0' })).toMatch(/whole pixels/);
    expect(problem({ max_height: '20x' })).toMatch(/whole pixels/);
    expect(problem({ max_width: '9000' })).toMatch(/whole pixels/);
    expect(problem({ quality: '101' })).toMatch(/quality/);
    expect(problem({ code: 'Big' })).toMatch(/lower case/);
    expect(
      parseDraft(draft({ rules: [{ id: 'r', type: 'max_count', role: null, count: '' }] }))
    ).toMatchObject({ ok: false });
    expect(parseDraft(draft({ renditions: [row, { ...row, key: 'other' }] }))).toEqual({
      ok: false,
      problem: 'Two renditions have the same code'
    });
  });

  it('ignores a count typed for a rule that has none', () => {
    const parsed = parseDraft(
      draft({ rules: [{ id: 'r', type: 'no_images', role: null, count: '7' }] })
    );
    expect(parsed).toMatchObject({ ok: true, config: { rules: [{ count: null }] } });
  });
});

describe('freeRenditionCode', () => {
  it('finds a code no row has', () => {
    expect(freeRenditionCode([])).toBe('rendition');
    expect(freeRenditionCode(['rendition', 'rendition_2'])).toBe('rendition_3');
  });
});

describe('describeRule', () => {
  const label = (code: string) => code.toUpperCase();
  it('says what a rule asks for', () => {
    expect(describeRule({ id: 'a', type: 'no_images', role: null, count: null }, label)).toBe(
      'No images in any role'
    );
    expect(describeRule({ id: 'a', type: 'min_count', role: 'gallery', count: 3 }, label)).toBe(
      'At least 3 assets in GALLERY'
    );
    expect(
      describeRule({ id: 'a', type: 'white_background', role: 'main', count: null }, label)
    ).toBe('White background in MAIN');
  });
});
