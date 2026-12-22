import type { TaskDetail, TaskStatus } from '@hyllahq/api-types/tasksContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const TASK_VIEWS = ['assigned', 'created', 'all'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];
export const TASK_STATUSES = ['open', 'completed', 'cancelled', 'empty'] as const;
export const TASK_PAGE_SIZE = 25;

export type TaskSearch = {
  view?: TaskView;
  status?: TaskStatus;
  page?: number;
  task?: string;
};

const tasksKey = (workspace: string) => ['tasks', workspace] as const;
const taskKey = (workspace: string, id: string) => [...tasksKey(workspace), 'task', id] as const;

export const tasksQuery = (workspace: string, view: TaskView, status: TaskStatus, page: number) =>
  queryOptions({
    queryKey: [...tasksKey(workspace), { view, status, page }],
    queryFn: () =>
      api.tasks.list({
        workspace,
        view,
        status,
        offset: (page - 1) * TASK_PAGE_SIZE,
        limit: TASK_PAGE_SIZE
      }),
    refetchInterval: 30_000
  });

/** How many open tasks are assigned to the user, for the badge of the inbox. */
export const openAssignedTasksQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...tasksKey(workspace), 'open-count'],
    queryFn: () =>
      api.tasks.list({ workspace, view: 'assigned', status: 'open', offset: 0, limit: 1 }),
    select: page => page.total,
    refetchInterval: 30_000
  });

export const taskQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: taskKey(workspace, id),
    queryFn: () => api.tasks.get({ workspace, id }),
    refetchInterval: 30_000
  });

export const useTaskMutation = <Input>(
  change: (workspace: string, input: Input) => Promise<TaskDetail>
) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => change(workspace, input),
    onSuccess: task => client.setQueryData(taskKey(workspace, task.id), task),
    onSettled: () => client.invalidateQueries({ queryKey: tasksKey(workspace) })
  });
};
