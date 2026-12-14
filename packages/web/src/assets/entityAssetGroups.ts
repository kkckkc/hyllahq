import { t } from '../i18n/i18n';
import { ASSET_CONTENT_TYPES, type AssetKind } from '@hyllahq/api-types/assetsContract';
import type { AssetRole, EntityAsset } from '@hyllahq/api-types/assetLinksContract';

/** The role whose effective link is what a record shows first. */
export const MAIN_ROLE = 'main';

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

/**
 * The order of a record's own links in a role after one of them moves a step up or down, as link
 * ids; null when it cannot move that way.
 */
export const movedWithinRole = (
  items: readonly EntityAsset[],
  linkId: string,
  step: -1 | 1
): string[] | null => {
  const link = items.find(item => item.id === linkId && !item.inherited);
  if (!link) return null;
  const ids = items
    .filter(item => !item.inherited && item.role === link.role)
    .toSorted((a, b) => a.sort_order - b.sort_order)
    .map(item => item.id);
  const from = ids.indexOf(linkId);
  const to = from + step;
  if (to < 0 || to >= ids.length) return null;
  [ids[from], ids[to]] = [ids[to]!, ids[from]!];
  return ids;
};

export type Summary = {
  main: EntityAsset | null;
  /** The main image first, then the other effective images in order. */
  images: EntityAsset[];
  videos: EntityAsset[];
  documents: EntityAsset[];
};

/** What the record has, read from its effective links, for the preview of the tab. */
export const summaryOf = (items: readonly EntityAsset[]): Summary => {
  const effective = items.filter(item => item.effective);
  const main = effective.find(item => item.role === MAIN_ROLE && item.asset.kind === 'image');
  const images = effective.filter(item => item.asset.kind === 'image');
  return {
    main: main ?? null,
    images: main ? [main, ...images.filter(item => item !== main)] : images,
    videos: effective.filter(item => item.asset.kind === 'video'),
    documents: effective.filter(item => item.asset.kind === 'document')
  };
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

/** Whether the link has alt text, a caption or a language version in the locale. */
export const hasLocalised = (item: EntityAsset, locale: string) => {
  if (item.asset.kind === 'image') return (item.alt[locale] ?? '').trim() !== '';
  const purpose = item.asset.kind === 'video' ? 'caption' : 'version';
  return item.asset.locale_files.some(file => file.purpose === purpose && file.locale === locale);
};

/** The locales without alt text, caption or language version for a link, in the order given. */
export const missingLocalesOf = (item: EntityAsset, locales: readonly string[]) =>
  locales.filter(locale => !hasLocalised(item, locale));

/**
 * The alt text a locale shows: its own, else that of the first locale of its fallback chain that
 * has one. `from` is that locale, or null when the text is the locale's own or there is none.
 */
export const altFor = (
  alt: Readonly<Record<string, string>>,
  locale: string,
  chain: readonly string[]
) => {
  for (const code of [locale, ...chain]) {
    const text = alt[code];
    if (text !== undefined && text.trim() !== '') {
      return { text, from: code === locale ? null : code };
    }
  }
  return { text: '', from: null };
};
