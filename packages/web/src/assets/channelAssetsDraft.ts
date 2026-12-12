import type {
  AssetRule,
  AssetRuleType,
  ChannelAssetConfig,
  HeldBackReason,
  Rendition
} from '@hyllahq/api-types/assetDeliveryContract';
import { MAX_RENDITION_SIZE } from '@hyllahq/api-types/assetDeliveryContract';

export const FORMAT_LABELS = { webp: 'WebP', jpg: 'JPG', png: 'PNG' } as const;
export const FIT_LABELS = {
  inside: 'Fit inside the size',
  cover: 'Fill the size, cropping'
} as const;

export const RULE_TYPE_LABELS: Record<AssetRuleType, string> = {
  no_images: 'No images',
  min_count: 'At least',
  max_count: 'At most',
  white_background: 'White background'
};

export const HELD_BACK_LABELS: Record<HeldBackReason, string> = {
  not_in_channel: 'Limited to other channels',
  hidden: 'Hidden on this record',
  outranked: 'Another asset takes its place',
  rights_expired: 'Rights have expired',
  rendition_pending: 'Renditions are being generated'
};

/** A rendition row as it is edited: sizes stay text so a half typed number is not lost. */
export type RenditionDraft = Omit<Rendition, 'max_width' | 'max_height' | 'quality'> & {
  key: string;
  max_width: string;
  max_height: string;
  quality: string;
};

export type RuleDraft = Omit<AssetRule, 'count'> & { count: string };

export type ConfigDraft = {
  renditions: RenditionDraft[];
  rules: RuleDraft[];
  video: ChannelAssetConfig['video'];
  document: ChannelAssetConfig['document'];
};

export const toDraft = (config: ChannelAssetConfig): ConfigDraft => ({
  video: config.video,
  document: config.document,
  renditions: config.renditions.map(rendition => ({
    ...rendition,
    key: crypto.randomUUID(),
    max_width: String(rendition.max_width),
    max_height: String(rendition.max_height),
    quality: String(rendition.quality)
  })),
  rules: config.rules.map(rule => ({
    ...rule,
    count: rule.count === null ? '' : String(rule.count)
  }))
});

/** The first code `rendition`, `rendition_2`, … that no row has. */
export const freeRenditionCode = (taken: readonly string[]) => {
  for (let n = 1; ; n++) {
    const code = n === 1 ? 'rendition' : `rendition_${n}`;
    if (!taken.includes(code)) return code;
  }
};

export const newRendition = (taken: readonly string[]): RenditionDraft => ({
  key: crypto.randomUUID(),
  code: freeRenditionCode(taken),
  format: 'webp',
  max_width: '2000',
  max_height: '2000',
  fit: 'inside',
  quality: '80'
});

export const newRule = (): RuleDraft => ({
  id: crypto.randomUUID(),
  type: 'no_images',
  role: null,
  count: ''
});

const wholeNumber = (text: string, min: number, max: number) => {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
};

export type ParsedConfig =
  | { ok: true; config: Omit<ChannelAssetConfig, 'channel'> }
  | { ok: false; problem: string };

/** The configuration to save, or what is wrong with the draft. */
export const parseDraft = (draft: ConfigDraft): ParsedConfig => {
  const renditions: Rendition[] = [];
  for (const row of draft.renditions) {
    const max_width = wholeNumber(row.max_width, 1, MAX_RENDITION_SIZE);
    const max_height = wholeNumber(row.max_height, 1, MAX_RENDITION_SIZE);
    const quality = wholeNumber(row.quality, 1, 100);
    if (!/^[a-z][a-z0-9_]*$/.test(row.code)) {
      return {
        ok: false,
        problem: `Use lower case letters, digits and underscores in “${row.code}”, starting with a letter`
      };
    }
    if (max_width === null || max_height === null) {
      return {
        ok: false,
        problem: `The size of “${row.code}” must be whole pixels from 1 to ${MAX_RENDITION_SIZE}`
      };
    }
    if (quality === null) {
      return { ok: false, problem: `The quality of “${row.code}” must be from 1 to 100` };
    }
    renditions.push({
      code: row.code,
      format: row.format,
      max_width,
      max_height,
      fit: row.fit,
      quality
    });
  }
  const codes = renditions.map(rendition => rendition.code);
  if (new Set(codes).size !== codes.length) {
    return { ok: false, problem: 'Two renditions have the same code' };
  }
  const rules: AssetRule[] = [];
  for (const row of draft.rules) {
    const counted = row.type === 'min_count' || row.type === 'max_count';
    const count = counted ? wholeNumber(row.count, 0, 1000) : null;
    if (counted && count === null) {
      return { ok: false, problem: 'A rule on a number of assets needs a whole number' };
    }
    rules.push({ id: row.id, type: row.type, role: row.role, count });
  }
  return { ok: true, config: { renditions, rules, video: draft.video, document: draft.document } };
};

/** A rule in words, such as “At least 3 assets in gallery”. */
export const describeRule = (rule: AssetRule, roleLabel: (code: string) => string) => {
  const where = rule.role === null ? 'in any role' : `in ${roleLabel(rule.role)}`;
  switch (rule.type) {
    case 'no_images':
      return `No images ${where}`;
    case 'min_count':
      return `At least ${rule.count ?? 0} assets ${where}`;
    case 'max_count':
      return `At most ${rule.count ?? 0} assets ${where}`;
    default:
      return `White background ${where}`;
  }
};
