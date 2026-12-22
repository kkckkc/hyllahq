import { resolveAlt } from '@hyllahq/api-types/altText';
import { t } from '../i18n/i18n';
import { ASSET_CONTENT_TYPES, type AssetKind } from '@hyllahq/api-types/assetsContract';
import type { AssetRole, EntityAsset } from '@hyllahq/api-types/assetLinksContract';

export const KIND_TITLES: Record<AssetKind, string> = {
  image: 'Images',
  video: 'Video',
  document: 'Documents'
};

const KINDS: AssetKind[] = ['image', 'video', 'document'];

export type KindSection = {
  kind: AssetKind;
  title: string;
  /** Linked on the record itself. */
  own: EntityAsset[];
  /** Linked on a record above, hidden or not. */
  inherited: EntityAsset[];
};

/** The links of a record as sections of images, video and documents; empty ones are kept. */
export const sectionsOf = (items: readonly EntityAsset[]): KindSection[] =>
  KINDS.map(kind => ({
    kind,
    title: KIND_TITLES[kind],
    own: items.filter(item => item.asset.kind === kind && !item.inherited),
    inherited: items.filter(item => item.asset.kind === kind && item.inherited)
  }));

export type LinkState = 'own' | 'inherited' | 'hidden-here' | 'hidden-above' | 'outranked';

/**
 * How a link stands for the record: its own, inherited, hidden (here, which can be undone here,
 * or above, which cannot), or in a role with one link per level and outranked by a nearer one.
 */
export const stateOf = (item: EntityAsset): LinkState => {
  if (item.hidden_above) return 'hidden-above';
  if (item.hidden_here) return 'hidden-here';
  if (!item.effective) return 'outranked';
  return item.inherited ? 'inherited' : 'own';
};

const EXTENSION_KINDS: Record<string, AssetKind> = {
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  tif: 'image',
  tiff: 'image',
  mp4: 'video',
  pdf: 'document'
};

/** The kind of asset a file will become, from its type or else its extension; null if none. */
export const kindOfFile = (file: Pick<File, 'name' | 'type'>): AssetKind | null => {
  const byType = (ASSET_CONTENT_TYPES as Record<string, AssetKind>)[file.type];
  if (byType) return byType;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_KINDS[extension] ?? null;
};

/** The roles that take a kind of asset, in the order of the workspace. */
export const rolesFor = (roles: readonly AssetRole[], kind: AssetKind | null) =>
  kind === null ? [] : roles.filter(role => role.kinds.includes(kind));

/**
 * The role a new link of this kind starts in: the first that is not a single role, so that a
 * link never replaces a main image unless the user asks for it.
 */
export const defaultRole = (roles: readonly AssetRole[], kind: AssetKind | null) => {
  const fitting = rolesFor(roles, kind);
  return (fitting.find(role => !role.single) ?? fitting[0])?.code ?? null;
};

/** What a locale is missing on a link: alt text of an image, a caption of a video, a version of a document. */
export const LOCALISED_NOUN: Record<AssetKind, string> = {
  get image() {
    return t('assets.nounAltText');
  },
  get video() {
    return t('assets.nounCaptions');
  },
  get document() {
    return t('assets.nounLanguageVersions');
  }
};

/** Whether the link has alt text (its own or the default of the image), a caption or a language version in the locale. */
export const hasLocalised = (item: EntityAsset, locale: string) => {
  if (item.asset.kind === 'image') {
    return resolveAlt(item.alt, item.asset.default_alt, locale, []) !== null;
  }
  const purpose = item.asset.kind === 'video' ? 'caption' : 'version';
  return item.asset.locale_files.some(file => file.purpose === purpose && file.locale === locale);
};

/** The locales without alt text, caption or language version for a link, in the order given. */
export const missingLocalesOf = (item: EntityAsset, locales: readonly string[]) =>
  locales.filter(locale => !hasLocalised(item, locale));
