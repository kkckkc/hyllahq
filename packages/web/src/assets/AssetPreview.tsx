import type { Asset, AssetKind } from '@hyllahq/api-types/assetsContract';
import { type ReactNode, useState } from 'react';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { assetThumbnailUrl } from './assetFiles';
import styles from './AssetPreview.module.css';

const Glyph = ({ size, children }: { size: number; children: ReactNode }) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

const KindIcon = ({ kind, size }: { kind: AssetKind; size: number }) =>
  kind === 'image' ? (
    <Glyph size={size}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
    </Glyph>
  ) : kind === 'video' ? (
    <Glyph size={size}>
      <path d="M8 5v14l11-7z" fill="currentColor" stroke="none" />
    </Glyph>
  ) : (
    <Glyph size={size}>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6" />
      <path d="M8 13h8M8 17h5" />
    </Glyph>
  );

/** The thumbnail of an asset, or the icon of its kind when it has none. */
export const Preview = ({ asset, size }: { asset: Asset; size: 'card' | 'large' }) => {
  const workspace = useWorkspaceId();
  const src = `${assetThumbnailUrl(workspace, asset.id)}?v=${encodeURIComponent(asset.updated_at)}`;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <span className={styles.preview} data-size={size} data-kind={asset.kind}>
      {asset.has_thumbnail && failedSrc !== src ? (
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailedSrc(src)} />
      ) : (
        <KindIcon kind={asset.kind} size={size === 'card' ? 22 : 36} />
      )}
    </span>
  );
};
