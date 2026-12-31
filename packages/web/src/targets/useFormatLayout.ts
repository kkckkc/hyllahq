import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryFormat } from '@hyllahq/api-types/deliveriesContract';
import { hasSetAttributes } from '@hyllahq/api-types/formatAttributes';
import { fillsOf } from '@hyllahq/api-types/formatSources';
import { useQuery } from '@tanstack/react-query';
import { channelAssetsQuery } from '../assets/channelAssetQueries';
import { categoryTreesQuery } from '../categories/categoryQueries';
import type { ColumnRow, ExportField } from '../channels/deliveryTemplateDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type Layout, layoutRows } from './formatLayout';

/**
 * The attributes of a target whose format has names of its own, with what they are filled from.
 * Null for other formats, and until the fields of the channel are known.
 */
export const useFormatLayout = (
  {
    channel,
    format,
    columns
  }: {
    channel: Channel;
    format: DeliveryFormat;
    columns: ColumnRow[] | null;
  },
  fields: ExportField[] | undefined
): Layout | null => {
  const workspace = useWorkspaceId();
  const enabled = hasSetAttributes(format);
  const assets = useQuery({ ...channelAssetsQuery(workspace, channel.code), enabled });
  const trees = useQuery({ ...categoryTreesQuery(workspace), enabled });
  if (!hasSetAttributes(format) || fields === undefined) return null;
  return {
    format,
    rows: layoutRows(format, columns, fields),
    fields,
    fills: assets.data && trees.data && fillsOf(channel, assets.data, trees.data)
  };
};
