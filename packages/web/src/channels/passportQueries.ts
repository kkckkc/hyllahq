import type { PassportAudience } from '@hyllahq/api-types/passportAccess';
import type { PassportSettings } from '@hyllahq/api-types/passportContract';
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const passportQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['passport', workspace, channel],
    queryFn: () => api.passport.get({ workspace, channel })
  });

/** The settings of every passport channel. The key is longer than that of any one channel. */
export const passportsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['passport', workspace, 'all', 'settings'],
    queryFn: () => api.passport.list({ workspace })
  });

export const PASSPORT_ITEMS_PAGE = 100;

/** A page of the serial items of a record, after the item `after`; the last page stays meanwhile. */
export const passportItemsQuery = (
  workspace: string,
  channel: string,
  record: string,
  after?: string
) =>
  queryOptions({
    queryKey: ['passport', workspace, channel, 'items', record, after ?? null],
    queryFn: () =>
      api.passport.items({
        workspace,
        channel,
        record,
        limit: PASSPORT_ITEMS_PAGE,
        ...(after === undefined ? {} : { after })
      }),
    placeholderData: keepPreviousData
  });

export const useSavePassport = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: Omit<PassportSettings, 'channel'>) =>
      api.passport.put({ workspace, channel, ...settings }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['passport', workspace] })
  });
};

export const passportGrantsQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['passport-access', workspace, channel],
    queryFn: () => api.passportAccess.list({ workspace, channel })
  });

export const useCreateGrant = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (grant: {
      name: string;
      audience: PassportAudience;
      records: string[];
      expires_at: string;
    }) => api.passportAccess.create({ workspace, channel, ...grant }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['passport-access', workspace, channel] })
  });
};

export const useRevokeGrant = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.passportAccess.revoke({ workspace, channel, id }),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['passport-access', workspace, channel] })
  });
};

/** The ZIP of the QR codes of a passport channel's records, or of the named ones. */
export const qrDownloadUrl = (workspace: string, channel: string, records?: readonly string[]) =>
  `/api/workspaces/${encodeURIComponent(workspace)}/channels/${encodeURIComponent(channel)}/passport/qr${
    records === undefined ? '' : `?records=${encodeURIComponent(records.join(','))}`
  }`;

/** The QR code of one record's Digital Link, as an SVG. */
export const recordQrUrl = (workspace: string, channel: string, record: string) =>
  `${qrDownloadUrl(workspace, channel)}/${encodeURIComponent(record)}`;

/** The ZIP of the QR codes of the page of serial items after the item `after`. */
export const itemsQrUrl = (workspace: string, channel: string, record: string, after?: string) =>
  `${recordQrUrl(workspace, channel, record)}/items?limit=${PASSPORT_ITEMS_PAGE}${
    after === undefined ? '' : `&after=${encodeURIComponent(after)}`
  }`;

/** The QR code of one serial item, as an SVG. */
export const itemQrUrl = (workspace: string, channel: string, record: string, item: string) =>
  `${recordQrUrl(workspace, channel, record)}/items/${encodeURIComponent(item)}`;
