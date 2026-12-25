import type { AssetKind } from '@hyllahq/api-types/assetsContract';
import { t } from '../i18n/i18n';

/** A kind of asset as a heading or column names it. */
export const assetKindTitle = (kind: AssetKind) =>
  kind === 'image'
    ? t('assets.images')
    : kind === 'video'
      ? t('common.video')
      : t('common.documents');
