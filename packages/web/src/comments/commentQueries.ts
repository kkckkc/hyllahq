import type { CommentNotificationLevel } from '@hyllahq/api-types/commentsContract';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import type { CommentTarget } from './commentTarget';

const POLL_MS = 60_000;

export const entityThreadsQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['comments', workspace, 'entity', entityId],
    queryFn: () => api.comments.listForEntity({ workspace, entityId }),
    refetchInterval: POLL_MS
  });

export const threadQuery = (workspace: string, threadId: string) =>
  queryOptions({
    queryKey: ['comments', workspace, 'thread', threadId],
    queryFn: () => api.comments.get({ workspace, threadId }),
    refetchInterval: POLL_MS
  });

/** Who can be mentioned on a record, or on a value of it. */
export const mentionableQuery = (
  workspace: string,
  entityId: string,
  attributeId: string | null,
  locale: string
) =>
  queryOptions({
    queryKey: ['comments', workspace, 'mentionable', entityId, attributeId, locale],
    queryFn: () =>
      api.comments.mentionable({
        workspace,
        entityId,
        ...(attributeId === null ? {} : { attribute_id: attributeId }),
        locale
      })
  });

const useInvalidateComments = (workspace: string) => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['comments', workspace] });
};

export type CommentMessage = { body: string; mentions: string[] };

export const useStartThread = (workspace: string) => {
  const invalidate = useInvalidateComments(workspace);
  return useMutation({
    mutationFn: ({ target, ...message }: CommentMessage & { target: CommentTarget }) =>
      api.comments.create({
        workspace,
        entityId: target.entityId,
        ...(target.attributeId === null
          ? {}
          : {
              attribute_id: target.attributeId,
              locale: target.locale,
              catalog: target.catalog,
              channel: target.channel
            }),
        ...message
      }),
    onSettled: invalidate
  });
};

export const useReply = (workspace: string, threadId: string) => {
  const invalidate = useInvalidateComments(workspace);
  return useMutation({
    mutationFn: (message: CommentMessage) =>
      api.comments.reply({ workspace, threadId, ...message }),
    onSettled: invalidate
  });
};

export const useSetResolved = (workspace: string, threadId: string) => {
  const invalidate = useInvalidateComments(workspace);
  return useMutation({
    mutationFn: (resolved: boolean) => api.comments.setResolved({ workspace, threadId, resolved }),
    onSettled: invalidate
  });
};

export const useSetFollowing = (workspace: string, threadId: string) => {
  const invalidate = useInvalidateComments(workspace);
  return useMutation({
    mutationFn: (following: boolean) => api.comments.follow({ workspace, threadId, following }),
    onSettled: invalidate
  });
};

/** How much of the comment activity on a record the user is told about. */
export const notificationLevelQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['comments', workspace, 'notification-level', entityId],
    queryFn: () => api.comments.getNotificationLevel({ workspace, entityId })
  });

export const useSetNotificationLevel = (workspace: string, entityId: string) => {
  const invalidate = useInvalidateComments(workspace);
  return useMutation({
    mutationFn: (level: CommentNotificationLevel) =>
      api.comments.setNotificationLevel({ workspace, entityId, level }),
    onSettled: invalidate
  });
};
