import type {
  RegistrationStatus,
  RegistryEnvironment,
  RegistrySettings
} from '@hyllahq/api-types/passportRegistry';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** How often what is under way is looked at. */
export const REGISTRY_POLL_MS = 5_000;

export const isUnderWay = (status: RegistrationStatus | undefined) =>
  status === 'queued' || status === 'submitted';

export const registryQuery = (workspace: string, channel: string) =>
  queryOptions({
    queryKey: ['passport-registry', workspace, channel],
    queryFn: () => api.passportRegistry.get({ workspace, channel }),
    refetchInterval: REGISTRY_POLL_MS
  });

/** The first registrations with the status, for a look at what went wrong. */
export const registrationsQuery = (
  workspace: string,
  channel: string,
  status: RegistrationStatus,
  count: number
) =>
  queryOptions({
    queryKey: ['passport-registry', workspace, channel, 'registrations', status, count],
    queryFn: () => api.passportRegistrations.list({ workspace, channel, status, limit: 20 }),
    enabled: count > 0
  });

const useRegistryChange = <TInput, TOutput>(
  workspace: string,
  channel: string,
  mutationFn: (input: TInput) => Promise<TOutput>
) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['passport-registry', workspace, channel] }),
        queryClient.invalidateQueries({ queryKey: ['passport', workspace, channel, 'items'] })
      ])
  });
};

export const useSaveRegistry = (workspace: string, channel: string) =>
  useRegistryChange(
    workspace,
    channel,
    (settings: {
      environment: RegistryEnvironment;
      registrant: string;
      client_id: string | null;
      auto: boolean;
    }) => api.passportRegistry.put({ workspace, channel, ...settings })
  );

export const useCreateRegistryKey = (workspace: string, channel: string) =>
  useRegistryChange<void, RegistrySettings>(workspace, channel, () =>
    api.passportRegistry.createKey({ workspace, channel })
  );

export const useTestRegistry = (workspace: string, channel: string) =>
  useRegistryChange<void, { ok: boolean; message: string | null }>(workspace, channel, () =>
    api.passportRegistry.test({ workspace, channel })
  );

/** Registers named items of a record, all of a record, or all of the channel. */
export const useRegisterPassports = (workspace: string, channel: string) =>
  useRegistryChange(workspace, channel, (what: { record?: string; items?: string[] }) =>
    api.passportRegistrations.register({ workspace, channel, ...what })
  );
