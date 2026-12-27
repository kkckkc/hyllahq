import type { StructuralChange } from '@hyllahq/api-types/structuralChangesContract';
import { invalidateAssetData } from '../assets/assetCache';
import type { ChangeRequestItemInput } from '@hyllahq/api-types/changeRequestsContract';
import {
  keepPreviousData,
  type QueryClient,
  queryOptions,
  useMutation,
  useQueryClient
} from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { transfersKey } from '../transfers/transferQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const CHANGE_PAGE_SIZE = 25;

/** Which requests the Changes page lists. */
export const CHANGE_VIEWS = [
  'awaiting',
  'mine',
  'pending',
  'all',
  'suggestions',
  'classifications',
  'tags'
] as const;
export type ChangeView = (typeof CHANGE_VIEWS)[number];

export type ChangesSearch = {
  view?: ChangeView;
  /** Only what this bulk action or import proposed */
  run?: string;
  /** Only what the rule with this code proposed */
  rule?: string;
  page?: number;
};

/** Every change request query lives under this key, so one invalidation refreshes them all. */
export const changeRequestsKey = (workspace: string) => ['change-requests', workspace] as const;

export const changeRequestsQuery = (workspace: string, search: ChangesSearch) =>
  queryOptions({
    queryKey: [...changeRequestsKey(workspace), 'list', search],
    queryFn: () => {
      const view = search.view ?? 'awaiting';
      return api.changeRequests.list({
        workspace,
        ...(view === 'pending' ? { status: 'pending' as const } : {}),
        mine: view === 'mine' ? 'true' : 'false',
        awaiting_me: view === 'awaiting' ? 'true' : 'false',
        ...(search.run ? { job_run_id: search.run } : {}),
        ...(search.rule ? { rule: search.rule } : {}),
        // Those of a run or a rule are listed as one
        without_runs: view === 'awaiting' && !search.run && !search.rule ? 'true' : 'false',
        limit: CHANGE_PAGE_SIZE,
        offset: ((search.page ?? 1) - 1) * CHANGE_PAGE_SIZE
      });
    },
    placeholderData: keepPreviousData,
    // AI suggestions are not change requests, and are listed by their own queries
    enabled: !['suggestions', 'classifications', 'tags'].includes(search.view ?? '')
  });

/** The bulk actions and imports with proposals that wait for the user. */
export const proposingRunsQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...changeRequestsKey(workspace), 'runs'],
    queryFn: () => api.changeRequests.runs({ workspace })
  });

/** The rules with proposals that wait for the user. */
export const proposingRulesQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...changeRequestsKey(workspace), 'rules'],
    queryFn: () => api.changeRequests.ruleProposals({ workspace })
  });

/** Starts the job that approves or rejects all that a run or a rule proposed. */
export const useDecideRun = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      from,
      ...input
    }: {
      from: { run: string } | { rule: string };
      decision: 'approve' | 'reject';
      comment?: string;
    }) =>
      'run' in from
        ? api.changeRequests.decideRun({ workspace, job_run_id: from.run, ...input })
        : api.changeRequests.decideRule({ workspace, code: from.rule, ...input }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: changeRequestsKey(workspace) }),
        queryClient.invalidateQueries({ queryKey: transfersKey(workspace) })
      ])
  });
};

export const changeRequestQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: [...changeRequestsKey(workspace), 'one', id],
    queryFn: () => api.changeRequests.get({ workspace, id })
  });

/** The open requests on one record, for the banner on the record page. */
export const entityChangeRequestsQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: [...changeRequestsKey(workspace), 'entity', entityId],
    queryFn: () =>
      api.changeRequests.list({
        workspace,
        entity_id: entityId,
        mine: 'false',
        awaiting_me: 'false',
        limit: 100,
        offset: 0
      }),
    select: page => page.items.filter(item => item.status === 'draft' || item.status === 'pending')
  });

/** What waits for the user, polled so the sidebar keeps up with what others submit. */
export const changeCountQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...changeRequestsKey(workspace), 'count'],
    queryFn: () => api.changeRequests.count({ workspace }),
    refetchInterval: 30_000
  });

export const useProposeChanges = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      entity_id: string;
      title: string;
      items: ChangeRequestItemInput[];
      structural_changes?: StructuralChange[];
      expected_structure?: string;
      submit: boolean;
      draftId?: string;
    }) => {
      const { draftId, ...body } = input;
      if (!draftId) return api.changeRequests.create({ workspace, ...body });
      const draft = await api.changeRequests.update({
        workspace,
        id: draftId,
        title: body.title,
        items: body.items,
        ...(body.structural_changes ? { structural_changes: body.structural_changes } : {}),
        ...(body.expected_structure ? { expected_structure: body.expected_structure } : {})
      });
      return body.submit ? api.changeRequests.submit({ workspace, id: draft.id }) : draft;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: changeRequestsKey(workspace) })
  });
};

export type ChangeAction =
  | { action: 'submit' | 'withdraw' | 'reopen' }
  | { action: 'approve'; comment?: string; overwrite_stale: boolean }
  | { action: 'reject'; comment: string };

/** Refreshes what a decision may change: approving changes records as well. */
const refreshDecided = (queryClient: QueryClient, workspace: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: changeRequestsKey(workspace) }),
    queryClient.invalidateQueries({ queryKey: ['values', workspace] }),
    queryClient.invalidateQueries({ queryKey: ['notifications', workspace] }),
    queryClient.invalidateQueries({ queryKey: ['entities'] }),
    invalidateAssetData(queryClient, workspace)
  ]);

/** Approves or rejects several requests, each on its own, and answers how each went. */
export const useDecideRequests = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { ids: string[]; decision: 'approve' | 'reject'; comment?: string }) =>
      api.changeRequests.decide({ workspace, ...input }),
    onSettled: () => refreshDecided(queryClient, workspace)
  });
};

/** Moves a request along. */
export const useChangeRequestAction = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string } & ChangeAction) => {
      const target = { workspace, id: input.id };
      switch (input.action) {
        case 'submit':
          return api.changeRequests.submit(target);
        case 'withdraw':
          return api.changeRequests.withdraw(target);
        case 'reopen':
          return api.changeRequests.reopen(target);
        case 'approve':
          return api.changeRequests.approve({
            ...target,
            ...(input.comment === undefined ? {} : { comment: input.comment }),
            overwrite_stale: input.overwrite_stale
          });
        case 'reject':
          return api.changeRequests.reject({ ...target, comment: input.comment });
      }
    },
    onSettled: () => refreshDecided(queryClient, workspace)
  });
};
