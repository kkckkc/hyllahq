import { t } from '../i18n/i18n';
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
  get inside() {
    return t('assets.fitInside');
  },
  get cover() {
    return t('assets.fitCover');
  }
};

export const RULE_TYPE_LABELS: Record<AssetRuleType, string> = {
  get no_images() {
    return t('assets.ruleNoImages');
  },
  get min_count() {
    return t('assets.ruleAtLeast');
  },
  get max_count() {
    return t('assets.ruleAtMost');
  },
  get white_background() {
    return t('assets.ruleWhiteBackground');
  }
};

export const HELD_BACK_LABELS: Record<HeldBackReason, string> = {
  get not_in_channel() {
    return t('assets.heldNotInChannel');
  },
  get hidden() {
    return t('assets.heldHidden');
  },
  get outranked() {
    return t('assets.heldOutranked');
  },
  get rights_expired() {
    return t('assets.heldRightsExpired');
  },
  get rendition_pending() {
    return t('assets.heldRenditionPending');
  }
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
  public_images: boolean;
};

export const toDraft = (config: ChannelAssetConfig): ConfigDraft => ({
  video: config.video,
  document: config.document,
  public_images: config.public_images,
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
  { ok: true; config: Omit<ChannelAssetConfig, 'channel'> } | { ok: false; problem: string };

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
        problem: t('assets.renditionCodeRule', { code: row.code })
      };
    }
    if (max_width === null || max_height === null) {
      return {
        ok: false,
        problem: t('assets.renditionSizeRule', { code: row.code, max: MAX_RENDITION_SIZE })
      };
    }
    if (quality === null) {
      return { ok: false, problem: t('assets.renditionQualityRule', { code: row.code }) };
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
    return { ok: false, problem: t('assets.duplicateRenditionCode') };
  }
  const rules: AssetRule[] = [];
  for (const row of draft.rules) {
    const counted = row.type === 'min_count' || row.type === 'max_count';
    const count = counted ? wholeNumber(row.count, 0, 1000) : null;
    if (counted && count === null) {
      return { ok: false, problem: t('assets.ruleNeedsNumber') };
    }
    rules.push({ id: row.id, type: row.type, role: row.role, count });
  }
  const { video, document, public_images } = draft;
  return { ok: true, config: { renditions, rules, video, document, public_images } };
};

/** A rule in words, such as “At least 3 assets in gallery”. */
export const describeRule = (rule: AssetRule, roleLabel: (code: string) => string) => {
  const where =
    rule.role === null ? t('assets.inAnyRole') : t('assets.inRole', { role: roleLabel(rule.role) });
  switch (rule.type) {
    case 'no_images':
      return t('assets.describeNoImages', { where });
    case 'min_count':
      return t('assets.describeAtLeast', { count: rule.count ?? 0, where });
    case 'max_count':
      return t('assets.describeAtMost', { count: rule.count ?? 0, where });
    default:
      return t('assets.describeWhiteBackground', { where });
  }
};
