import type { ValueScope } from '../values/valueScope';
import { notify as deliver } from '../notifications/notify';
import { randomUUID } from 'node:crypto';
import type {
  Comment,
  CommentNotificationLevel,
  CommentThread
} from '@hyllahq/api-types/commentsContract';
import { type Access, authorize } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { labellerIn } from '../locales/modelLabels';
import { english } from '../../i18n/translator';
import type { UserDbResult } from '../auth/db/authDatabase';
import { requireWritableEntity } from '../merges/mergedRecords';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { type ReadValue, readValues, subtree } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';
import { readTitles } from '../variants/variantTree';
import { toAccess } from '../workspace/access';
import {
  groupsByAttribute,
  recordCatalogs,
  rightOnRecord,
  valueReachesOf,
  viewableValues
} from '../workspace/recordAccess';
import type { CommentDb, CommentThreadDb, ThreadValueDb } from './db/commentsDatabase';
import { whereItSits } from './valueSits';

/** Who reads or writes comments, and what they may see. */
export type Viewer = {
  workspaceId: string;
  userId: string;
  access: Access;
  /** The locales they want the names of attributes in; the model language when left out. */
  nameLocales?: readonly string[];
};

const EXCERPT_LENGTH = 200;

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Comment thread not found' });

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/**
 * Which threads of a record the viewer can see: those on the record when they can read it, those
 * on a value when they can read the value.
 */
const threadReach = async (db: DatabaseAdapter, viewer: Viewer, entityId: string) => {
  const { workspaceId, access } = viewer;
  const record =
    (await rightOnRecord(db, access, workspaceId, entityId, 'data.view')) === 'allowed';
  const values = await viewableValues(db, access, workspaceId, entityId);
  return (thread: CommentThreadDb) =>
    record && (thread.attribute_id === null || values(thread.attribute_id, thread.locale));
};

/** A thread the viewer can see; anything else is not found. */
export const loadThread = async (db: DatabaseAdapter, viewer: Viewer, threadId: string) => {
  const thread = await db.comments.getThread(viewer.workspaceId, threadId);
  if (thread === null) throw notFound();
  const reaches = await threadReach(db, viewer, thread.entity_id);
  if (!reaches(thread)) throw notFound();
  return thread;
};

export const canSeeThread = async (db: DatabaseAdapter, viewer: Viewer, threadId: string) => {
  const thread = await db.comments.getThread(viewer.workspaceId, threadId);
  return thread !== null && (await threadReach(db, viewer, thread.entity_id))(thread);
};

/** The people who can see the record, or the value of it, with what each of them may do. */
export const audienceOf = async (
  db: DatabaseAdapter,
  workspace: string,
  entityId: string,
  value: { attributeId: string; locale: string } | null
): Promise<Map<string, { user: UserDbResult; access: Access }>> => {
  const catalogs = (await recordCatalogs(db, workspace, entityId)) ?? [];
  const about =
    value === null
      ? { catalogs }
      : {
          catalogs,
          locale: value.locale,
          attributeGroups: (await groupsByAttribute(db, workspace)).get(value.attributeId) ?? []
        };
  const grants = Map.groupBy(
    await db.workspaces.listMemberGrants(workspace),
    grant => grant.user_id
  );
  const audience = new Map<string, { user: UserDbResult; access: Access }>();
  for (const user of await db.auth.listUsers()) {
    if (!user.is_active || user.kind !== 'person') continue;
    const access = toAccess(user, grants.get(user.id) ?? []);
    if (authorize(access, 'data.view', about)) audience.set(user.id, { user, access });
  }
  return audience;
};

const discussedValue = (thread: CommentThreadDb) =>
  thread.attribute_id === null ? null : { attributeId: thread.attribute_id, locale: thread.locale };

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The value of a thread's field as the viewer reads it; null when it has none they can see. */
const readThreadValue = async (db: DatabaseAdapter, viewer: Viewer, thread: CommentThreadDb) => {
  if (thread.attribute_id === null) return null;
  const readable = await viewableValues(db, viewer.access, viewer.workspaceId, thread.entity_id);
  const values = await readValues(
    db,
    viewer.workspaceId,
    thread.entity_id,
    { locale: thread.locale, catalog: thread.catalog, channel: thread.channel },
    { readable }
  );
  return values.find(value => value.attribute_id === thread.attribute_id) ?? null;
};

/** Who changed the value last after `version`, and when. */
const lastChange = async (
  db: DatabaseAdapter,
  workspace: string,
  current: ReadValue,
  attributeId: string,
  version: number
) => {
  const prefix = `${attributeId}|${current.from.locale}|${current.from.catalog}|${current.from.channel}|`;
  const changes = (
    await db.history.listChangesBetween(
      workspace,
      current.from.entity_id,
      version,
      Number.MAX_SAFE_INTEGER
    )
  ).filter(change => change.kind === 'value' && change.target_key.startsWith(prefix));
  const last = changes.at(-1);
  if (last === undefined) return null;
  return (await db.history.listChangesAt(workspace, [current.from.entity_id], last.sequence))
    ?.version;
};

/** The threads as the API shows them. */
export const toApiThreads = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  threads: readonly CommentThreadDb[]
): Promise<CommentThread[]> => {
  const comments = Map.groupBy(
    await db.comments.listComments(threads.map(thread => thread.id)),
    comment => comment.thread_id
  );
  const names = new Map((await db.auth.listUsers()).map(user => [user.id, user.display_name]));
  const person = (id: string | null) => {
    const name = id === null ? undefined : names.get(id);
    return name === undefined ? null : { id: id!, name };
  };
  const toComment = (comment: CommentDb): Comment => ({
    id: comment.id,
    author: person(comment.author),
    body: comment.body,
    mentions: comment.mentions.map(person).filter(mentioned => mentioned !== null),
    created_at: comment.created_at.toISOString()
  });
  const nameOf = await labellerIn(db, viewer.workspaceId, viewer.nameLocales ?? []);
  const read = new Map<string, Promise<ReadValue | null>>();
  const sitting = new Map<string, ReturnType<typeof whereItSits>>();
  const currentOf = async (thread: CommentThreadDb): Promise<CommentThread['current_value']> => {
    if (thread.attribute_id === null) return null;
    const key = [
      thread.entity_id,
      thread.attribute_id,
      thread.locale,
      thread.catalog,
      thread.channel
    ].join('|');
    if (!read.has(key)) read.set(key, readThreadValue(db, viewer, thread));
    const current = await read.get(key)!;
    if (current === null || current === undefined) return null;
    const changed =
      thread.value_version !== null && !sameValue(thread.value_snapshot?.value, current.value);
    const version =
      changed && thread.value_version !== null
        ? await lastChange(
            db,
            thread.workspace_id,
            current,
            thread.attribute_id,
            thread.value_version
          )
        : null;
    const sitsKey = [
      current.from.entity_id,
      thread.attribute_id,
      current.from.locale,
      current.from.catalog,
      current.from.channel
    ].join('|');
    if (!sitting.has(sitsKey)) {
      sitting.set(
        sitsKey,
        whereItSits(db, thread.workspace_id, current, thread.attribute_id, nameOf)
      );
    }
    return {
      sits: await sitting.get(sitsKey)!,
      value: current.value,
      source: current.from.source,
      from_entity_id: current.from.entity_id,
      changed,
      changed_by: person(version?.actor ?? null),
      changed_at: version?.created_at.toISOString() ?? null
    };
  };
  const currents = await Promise.all(threads.map(currentOf));
  const followers = Map.groupBy(
    (await db.comments.listFollowers(threads.map(thread => thread.id))).filter(
      follower => follower.following
    ),
    follower => follower.thread_id
  );
  const audiences = new Map<string, ReturnType<typeof audienceOf>>();
  const audienceOfThread = (thread: CommentThreadDb) => {
    const value = discussedValue(thread);
    const key = [thread.entity_id, value?.attributeId, value?.locale].join('|');
    if (!audiences.has(key)) {
      audiences.set(key, audienceOf(db, thread.workspace_id, thread.entity_id, value));
    }
    return audiences.get(key)!;
  };
  const followersOf = await Promise.all(
    threads.map(async thread => {
      const list = followers.get(thread.id) ?? [];
      if (list.length === 0) return list;
      const audience = await audienceOfThread(thread);
      return list.filter(follower => audience.has(follower.user_id));
    })
  );
  return threads.map((thread, index) => ({
    id: thread.id,
    entity_id: thread.entity_id,
    attribute_id: thread.attribute_id,
    locale: toApi(thread.locale),
    catalog: toApi(thread.catalog),
    channel: toApi(thread.channel),
    created_by: person(thread.created_by),
    created_at: thread.created_at.toISOString(),
    updated_at: thread.updated_at.toISOString(),
    resolved_at: thread.resolved_at?.toISOString() ?? null,
    resolved_by: person(thread.resolved_by),
    value_when_commented:
      thread.value_snapshot === null
        ? null
        : { value: thread.value_snapshot.value, source: thread.value_snapshot.source },
    current_value: currents[index] ?? null,
    comments: (comments.get(thread.id) ?? []).map(toComment),
    followers: (followersOf[index] ?? [])
      .map(follower => person(follower.user_id))
      .filter(follower => follower !== null),
    following: (followersOf[index] ?? []).some(follower => follower.user_id === viewer.userId)
  }));
};

export const listThreads = async (db: DatabaseAdapter, viewer: Viewer, entityId: string) => {
  if ((await db.entities.getEntity(viewer.workspaceId, entityId)) === null) {
    throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
  }
  const threads = await db.comments.listThreadsForEntities(
    viewer.workspaceId,
    await subtree(db, viewer.workspaceId, entityId)
  );
  const reach = new Map<string, Awaited<ReturnType<typeof threadReach>>>();
  const visible: CommentThreadDb[] = [];
  for (const thread of threads) {
    if (!reach.has(thread.entity_id)) {
      reach.set(thread.entity_id, await threadReach(db, viewer, thread.entity_id));
    }
    if (reach.get(thread.entity_id)!(thread)) visible.push(thread);
  }
  return toApiThreads(db, viewer, visible);
};

/**
 * Tells the people mentioned, and those who follow the thread, about a comment, as far as each
 * chose for the record. Only those in the audience hear of it, and never its author.
 */
const notify = async (
  db: DatabaseAdapter,
  thread: CommentThreadDb,
  comment: CommentDb,
  audience: Awaited<ReturnType<typeof audienceOf>>
) => {
  const workspace = thread.workspace_id;
  const recipients = new Map<string, 'comment.mention' | 'comment.reply'>();
  for (const follower of await db.comments.listFollowers([thread.id])) {
    if (follower.following) recipients.set(follower.user_id, 'comment.reply');
  }
  for (const userId of comment.mentions) recipients.set(userId, 'comment.mention');
  if (comment.author !== null) recipients.delete(comment.author);
  const levels = await db.comments.listNotificationLevels(workspace, thread.entity_id);

  const author = comment.author === null ? null : await db.auth.getUser(comment.author);
  const excerpt =
    comment.body.length > EXCERPT_LENGTH
      ? `${comment.body.slice(0, EXCERPT_LENGTH - 1)}…`
      : comment.body;
  for (const [userId, kind] of recipients) {
    const recipient = audience.get(userId);
    if (!recipient) continue;
    const level = levels.get(userId) ?? 'all';
    if (level === 'nothing' || (level === 'mentions' && kind === 'comment.reply')) continue;
    const reaches = await valueReachesOf(db, recipient.access, workspace, [thread.entity_id]);
    const titles = await readTitles(db, workspace, [thread.entity_id], reaches);
    const params: NotificationParams = {
      type: kind,
      user: author?.display_name ?? null,
      record: titles.get(thread.entity_id) ?? thread.entity_id,
      excerpt
    };
    await deliver(db, {
      id: randomUUID(),
      workspace_id: workspace,
      user_id: userId,
      kind,
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      comment_thread_id: thread.id,
      ...notificationText(params, english),
      params,
      dedupe_key: `comment:${comment.id}`,
      read_at: null,
      created_at: comment.created_at
    });
  }
};

/** Saves a comment and tells whom it concerns. Mentioning someone who cannot see it is refused. */
const addComment = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  thread: CommentThreadDb,
  message: { body: string; mentions: readonly string[] },
  at: Date
) => {
  const audience = await audienceOf(
    db,
    thread.workspace_id,
    thread.entity_id,
    discussedValue(thread)
  );
  const mentions = [...new Set(message.mentions)];
  if (mentions.some(id => !audience.has(id))) {
    throw badRequest('Someone you mention cannot see this');
  }
  const comment: CommentDb = {
    id: randomUUID(),
    thread_id: thread.id,
    author: viewer.userId,
    body: message.body,
    mentions,
    created_at: at
  };
  await db.comments.insertComment(comment);
  // Writing in a thread, or being mentioned in it, follows it unless the person unfollowed
  for (const userId of [viewer.userId, ...mentions]) {
    await db.comments.setFollowing(thread.id, userId, true, at, true);
  }
  await notify(db, thread, comment, audience);
};

/** Refuses a locale, catalog or channel that the value the thread is about does not have. */
const checkAddress = async (
  db: DatabaseAdapter,
  workspace: string,
  attributeId: string | null,
  { locale, catalog, channel }: ValueScope
) => {
  if (attributeId === null) {
    if (locale !== '' || catalog !== '' || channel !== '') {
      throw badRequest('A thread on a record has no locale, catalog or channel');
    }
    return;
  }
  const attribute = await db.attributes.getAttribute(workspace, attributeId);
  if (attribute === null) throw badRequest('Unknown attribute');
  if (attribute.localizable !== (locale !== '')) {
    throw badRequest(
      attribute.localizable ? 'The attribute needs a locale' : 'The attribute has no locales'
    );
  }
  if (!attribute.scopable && (catalog !== '' || channel !== '')) {
    throw badRequest('The attribute does not vary by channel and catalog');
  }
  if (catalog !== '' && channel !== '') throw badRequest('Choose a catalog or a channel, not both');
  if (locale !== '' && (await db.locales.getLocale(workspace, locale)) === null) {
    throw badRequest('Unknown locale');
  }
  if (channel !== '' && (await db.locales.getChannel(workspace, channel)) === null) {
    throw badRequest('Unknown channel');
  }
  if (catalog !== '' && (await db.catalogs.getCatalog(workspace, catalog)) === null) {
    throw badRequest('Unknown catalog');
  }
};

export const createThread = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  input: {
    entityId: string;
    attribute_id?: string | undefined;
    locale: string;
    catalog: string;
    channel: string;
    body: string;
    mentions: readonly string[];
  }
) =>
  db.core.transaction(async tx => {
    const { workspaceId, userId, access } = viewer;
    await requireWritableEntity(tx, access, workspaceId, input.entityId);
    const now = new Date();
    const thread: CommentThreadDb = {
      id: randomUUID(),
      workspace_id: workspaceId,
      entity_id: input.entityId,
      attribute_id: input.attribute_id ?? null,
      locale: toStored(input.locale),
      catalog: toStored(input.catalog),
      channel: toStored(input.channel),
      created_by: userId,
      value_snapshot: null,
      value_version: null,
      resolved_by: null,
      resolved_at: null,
      created_at: now,
      updated_at: now
    };
    await checkAddress(tx, workspaceId, thread.attribute_id, thread);
    if (!(await threadReach(tx, viewer, thread.entity_id))(thread)) throw notFound();
    if (thread.attribute_id !== null) {
      const value = await readThreadValue(tx, viewer, thread);
      const snapshot: ThreadValueDb | null = value && {
        value: value.value,
        source: value.from.source,
        entity_id: value.from.entity_id
      };
      thread.value_snapshot = snapshot;
      thread.value_version = await tx.values.currentSequence(workspaceId);
    }
    await tx.comments.insertThread(thread);
    await addComment(tx, viewer, thread, input, now);
    return (await toApiThreads(tx, viewer, [thread]))[0]!;
  });

export const replyToThread = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  threadId: string,
  message: { body: string; mentions: readonly string[] }
) =>
  db.core.transaction(async tx => {
    const thread = await loadThread(tx, viewer, threadId);
    const now = new Date();
    const updated = { ...thread, resolved_at: null, resolved_by: null, updated_at: now };
    await tx.comments.updateThread(updated);
    await addComment(tx, viewer, updated, message, now);
    return (await toApiThreads(tx, viewer, [updated]))[0]!;
  });

export const setThreadResolved = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  threadId: string,
  resolved: boolean
) =>
  db.core.transaction(async tx => {
    const thread = await loadThread(tx, viewer, threadId);
    if ((thread.resolved_at !== null) === resolved)
      return (await toApiThreads(tx, viewer, [thread]))[0]!;
    const now = new Date();
    const updated = {
      ...thread,
      resolved_at: resolved ? now : null,
      resolved_by: resolved ? viewer.userId : null,
      updated_at: now
    };
    await tx.comments.updateThread(updated);
    return (await toApiThreads(tx, viewer, [updated]))[0]!;
  });

export const setThreadFollowing = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  threadId: string,
  following: boolean
) =>
  db.core.transaction(async tx => {
    const thread = await loadThread(tx, viewer, threadId);
    await tx.comments.setFollowing(thread.id, viewer.userId, following, new Date(), false);
    return (await toApiThreads(tx, viewer, [thread]))[0]!;
  });

/** How much of the comment activity on a record the viewer is told about. */
export const getNotificationLevel = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  entityId: string
): Promise<CommentNotificationLevel> => {
  if ((await db.entities.getEntity(viewer.workspaceId, entityId)) === null) {
    throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
  }
  const levels = await db.comments.listNotificationLevels(viewer.workspaceId, entityId);
  return levels.get(viewer.userId) ?? 'all';
};

export const setNotificationLevel = async (
  db: DatabaseAdapter,
  viewer: Viewer,
  entityId: string,
  level: CommentNotificationLevel
) => {
  await getNotificationLevel(db, viewer, entityId);
  await db.comments.setNotificationLevel(viewer.workspaceId, entityId, viewer.userId, level);
  return level;
};
