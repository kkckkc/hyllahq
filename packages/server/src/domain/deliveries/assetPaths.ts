import { sendsAssetFiles } from '@hyllahq/api-types/deliveriesContract';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';

/** The folder a target is uploaded the files of assets to; null when it is sent links. */
export const assetsFolderOf = (
  target: Pick<
    DeliveryTargetDb,
    'assets' | 'assets_folder' | 'format' | 'method' | 'output_template'
  >
) => (sendsAssetFiles(target) ? target.assets_folder : null);
