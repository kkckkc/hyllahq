import type { PassportSettings } from '@hyllahq/api-types/passportContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const passportQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['passport', workspace, channel],
    queryFn: () => api.passport.get({ workspace, channel })
  });

export const useSavePassport = (workspace: string, channel: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: Omit<PassportSettings, 'channel'>) =>
      api.passport.put({ workspace, channel, ...settings }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['passport', workspace] })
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
