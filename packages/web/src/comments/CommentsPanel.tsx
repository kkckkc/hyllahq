import { placeParts, type ContentScope } from '../catalog/contentScope';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { CommentThread } from '@hyllahq/api-types/commentsContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { displayValue } from '../catalog/levelAttributes';
import { relativeTime } from '../catalog/relativeTime';
import { sourceLabel } from '../catalog/valueProvenance';
import { descendantsOf } from '../catalog/variantTree';
import { treeLabel } from '../catalog/VariantTreeLinks';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { Avatar } from './Avatar';
import { CommentComposer } from './CommentComposer';
import styles from './Comments.module.css';
import {
  notificationLevelQuery,
  useSetFollowing,
  useSetNotificationLevel,
  useStartThread
} from './commentQueries';
import { CommentTargetPicker } from './CommentTargetPicker';
import { type CommentTarget, isComplete, targetFromSelection } from './commentTarget';
import { CommentThreadView } from './CommentThreadView';
import { threadPlace } from './threadPlace';
import { type CommentSelection, isAtValue } from './threadSelection';

type Status = 'open' | 'resolved' | 'all';
type Kind = 'all' | 'record' | 'variant' | 'field';

const lastOf = (thread: CommentThread) => thread.comments.at(-1)?.created_at ?? thread.created_at;

/** Who follows a thread, and the button to follow or leave it. */
const FollowThread = ({ thread }: { thread: CommentThread }) => {
  const workspace = useWorkspaceId();
  const follow = useSetFollowing(workspace, thread.id);
  return (
    <div className={styles.contextBlock}>
      <div className={styles.followHead}>
        <span className={styles.contextHeading}>{t('comments.followingThread')}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          tone="neutral"
          aria-pressed={thread.following}
          disabled={follow.isPending}
          onClick={() => follow.mutate(!thread.following)}
        >
          {thread.following ? t('comments.unfollow') : t('comments.follow')}
        </Button>
      </div>
      {follow.error !== null && <p role="alert">{errorMessage(follow.error)}</p>}
      <div className={styles.followList}>
        {thread.followers.length === 0 ? (
          <span className={styles.meta}>{t('comments.noFollowers')}</span>
        ) : (
          thread.followers.map(person => (
            <span key={person.id} className={styles.follower}>
              <Avatar name={person.name} small />
              {person.name}
            </span>
          ))
        )}
      </div>
      <span className={styles.meta}>{t('comments.followHint')}</span>
    </div>
  );
};

/** The discussions of a record. */
export const CommentsPanel = ({
  entityTypeId,
  entityId,
  recordTitle,
  selection,
  threadId,
  threads,
  attributes,
  catalogs,
  channels,
  locales,
  treeItems,
  fieldAttributes,
  defaultLocale,
  compose,
  cellOf,
  onShowAll
}: {
  entityTypeId: string;
  entityId: string;
  /** The name of the record, for threads about the record itself */
  recordTitle: string;
  selection: CommentSelection;
  /** The thread to show even when it is resolved */
  threadId: string | undefined;
  threads: readonly CommentThread[];
  attributes: readonly Attribute[];
  catalogs: readonly { code: string; label: string }[];
  channels: readonly { code: string; label: string; catalog_code: string | null }[];
  locales: readonly { code: string; label: string }[];
  /** The records of the variant tree; empty outside one */
  treeItems: readonly EntityTreeItem[];
  /** The attributes of the record that a comment can be about */
  fieldAttributes: readonly Attribute[];
  /** The locale a comment on a field starts at */
  defaultLocale: string;
  /** Put the cursor in the new comment, as when it was asked for with a key */
  compose: boolean;
  /** The locale and scope at which an attribute is being edited */
  cellOf: (attribute: Attribute) => ContentScope & { locale: string };
  /** Back to every thread, from those of one attribute or the record */
  onShowAll: () => void;
}) => {
  const workspace = useWorkspaceId();
  const user = useQuery(currentUserQuery);
  const attribute = attributes.find(candidate => candidate.id === selection);
  const cell = attribute ? cellOf(attribute) : undefined;
  const level = useQuery(notificationLevelQuery(workspace, entityId));
  const setLevel = useSetNotificationLevel(workspace, entityId);
  const start = useStartThread(workspace);
  const [target, setTarget] = useState<CommentTarget>(() =>
    targetFromSelection(selection, entityId, attributes, cellOf)
  );
  // A button on a field, or a link, points the composer at it
  const [pointedAt, setPointedAt] = useState(`${entityId}:${selection}`);
  if (pointedAt !== `${entityId}:${selection}`) {
    setPointedAt(`${entityId}:${selection}`);
    setTarget(targetFromSelection(selection, entityId, attributes, cellOf));
  }
  const records = useMemo(() => {
    const below = descendantsOf(treeItems, entityId);
    return treeItems
      .filter(item => below.has(item.id))
      .map(item => ({ id: item.id, label: treeLabel(item, treeItems, attributes) }));
  }, [treeItems, entityId, attributes]);
  const variantOf = (id: string) =>
    id === entityId ? null : (records.find(record => record.id === id)?.label ?? null);
  const withVariant = (place: string, id: string) => {
    const variant = variantOf(id);
    return variant === null ? place : `${place} · ${variant}`;
  };
  const [status, setStatus] = useState<Status>(() =>
    threads.some(thread => thread.id === threadId && thread.resolved_at !== null) ? 'all' : 'open'
  );
  const [kind, setKind] = useState<Kind>('all');
  const [mine, setMine] = useState(false);
  const [expanded, setExpanded] = useState<string | undefined>(threadId);
  useEffect(() => {
    if (threadId === undefined) return;
    setExpanded(threadId);
    if (threads.some(thread => thread.id === threadId && thread.resolved_at !== null)) {
      setStatus('all');
    }
  }, [threadId, threads]);

  const mentionsMe = (thread: CommentThread) =>
    user.data !== undefined &&
    thread.comments.some(comment => comment.mentions.some(person => person.id === user.data?.id));
  const kindOf = (thread: CommentThread): Exclude<Kind, 'all'> =>
    thread.attribute_id !== null ? 'field' : thread.entity_id === entityId ? 'record' : 'variant';

  const scoped = threads.filter(thread => {
    if (selection === 'all') return true;
    if (selection === 'record')
      return thread.attribute_id === null && thread.entity_id === entityId;
    return cell !== undefined && isAtValue(thread, entityId, selection, cell);
  });
  const byStatus = (thread: CommentThread) =>
    status === 'all' || (status === 'open') === (thread.resolved_at === null);
  const inStatus = scoped.filter(byStatus);
  const inKind = inStatus.filter(thread => kind === 'all' || kindOf(thread) === kind);
  const shown = inKind
    .filter(thread => !mine || mentionsMe(thread))
    .sort((a, b) => lastOf(b).localeCompare(lastOf(a)));
  const count = (list: readonly CommentThread[]) => list.length;

  const placeOf = (thread: CommentThread) =>
    withVariant(threadPlace(thread, attributes, catalogs, channels, recordTitle), thread.entity_id);
  const place =
    attribute && cell
      ? threadPlace({ attribute_id: attribute.id, ...cell }, attributes, catalogs, channels)
      : recordTitle;
  const titleOf = (thread: CommentThread) =>
    thread.attribute_id === null
      ? (variantOf(thread.entity_id) ?? recordTitle)
      : (attributes.find(candidate => candidate.id === thread.attribute_id)?.label ??
        thread.attribute_id);
  const kindLabel = (thread: CommentThread) =>
    kindOf(thread) === 'record'
      ? t('comments.kindRecord')
      : kindOf(thread) === 'variant'
        ? t('comments.kindVariant')
        : t('comments.kindField');
  const scopeOf = (thread: CommentThread) => placeParts(thread, catalogs, channels);

  const statuses: { value: Status; label: string; n: number }[] = [
    {
      value: 'open',
      label: t('comments.statusOpen'),
      n: count(scoped.filter(t => t.resolved_at === null))
    },
    {
      value: 'resolved',
      label: t('comments.statusResolved'),
      n: count(scoped.filter(t => t.resolved_at !== null))
    },
    { value: 'all', label: t('comments.statusAll'), n: count(scoped) }
  ];
  const kinds: { value: Kind; label: string; n: number }[] = [
    { value: 'all', label: t('comments.kindAll'), n: count(inStatus) },
    {
      value: 'record',
      label: t('comments.kindRecord'),
      n: count(inStatus.filter(thread => kindOf(thread) === 'record'))
    },
    ...(treeItems.length > 1
      ? [
          {
            value: 'variant' as const,
            label: t('comments.kindVariant'),
            n: count(inStatus.filter(thread => kindOf(thread) === 'variant'))
          }
        ]
      : []),
    {
      value: 'field',
      label: t('comments.kindField'),
      n: count(inStatus.filter(thread => kindOf(thread) === 'field'))
    }
  ];

  const current = threads.find(thread => thread.id === expanded);
  const newLabel = t('comments.newThread', {
    place: withVariant(
      target.kind === 'field'
        ? threadPlace(
            { ...target, attribute_id: target.attributeId },
            attributes,
            catalogs,
            channels
          )
        : target.kind === 'variant'
          ? (variantOf(target.entityId) ?? recordTitle)
          : recordTitle,
      target.kind === 'field' ? target.entityId : entityId
    )
  });

  const shownValue = (thread: CommentThread, value: unknown) =>
    displayValue(
      value,
      attributes.find(candidate => candidate.id === thread.attribute_id)
    ) || t('comments.noValueWhenCommented');

  const card = (thread: CommentThread) => {
    const first = thread.comments[0];
    const replies = thread.comments.slice(1);
    const open = thread.resolved_at === null;
    const isExpanded = thread.id === expanded;
    const repliers = [...new Set(replies.map(comment => comment.author?.name ?? null))].slice(0, 3);
    return (
      <article
        key={thread.id}
        className={styles.card}
        data-current={isExpanded}
        data-resolved={!open}
        aria-label={placeOf(thread)}
      >
        <div className={styles.cardHead}>
          <span className={styles.chip} data-kind={kindOf(thread)}>
            {kindLabel(thread)}
          </span>
          <span className={styles.cardTitle}>{titleOf(thread)}</span>
          {thread.attribute_id !== null && variantOf(thread.entity_id) !== null && (
            <span className={styles.chip}>{variantOf(thread.entity_id)}</span>
          )}
          {scopeOf(thread).map(part => (
            <span key={part} className={styles.chip}>
              {part}
            </span>
          ))}
          {thread.current_value?.changed && (
            <span className={styles.chip} data-kind="changed">
              {t('comments.changedSince')}
            </span>
          )}
          {mentionsMe(thread) && (
            <span className={styles.chip} data-kind="you">
              {t('comments.mentionsYou')}
            </span>
          )}
          <span className={styles.spacer} />
          {open ? (
            <span className={styles.meta}>{relativeTime(lastOf(thread))}</span>
          ) : (
            <span className={styles.resolvedNote}>
              {t('comments.resolvedByWhen', {
                name: thread.resolved_by?.name ?? t('comments.someone'),
                when: relativeTime(thread.resolved_at ?? '')
              })}
            </span>
          )}
        </div>
        {thread.value_when_commented !== null && (
          <div className={styles.valueLine}>
            <span className={styles.eyebrow}>{t('comments.valueWhenCommented')}</span>
            <span className={styles.valueText}>
              {shownValue(thread, thread.value_when_commented.value)}
            </span>
          </div>
        )}
        {isExpanded ? (
          <CommentThreadView
            thread={thread}
            followControls={false}
            onCollapse={() => setExpanded(undefined)}
          />
        ) : (
          <button
            type="button"
            className={styles.summary}
            aria-label={t('comments.openThread', { place: placeOf(thread) })}
            onClick={() => setExpanded(thread.id)}
          >
            <Avatar name={first?.author?.name ?? null} />
            <span className={styles.summaryText}>
              <span className={styles.meta}>
                <span className={styles.author}>
                  {first?.author?.name ?? t('comments.someone')}
                </span>{' '}
                {first ? relativeTime(first.created_at) : ''}
              </span>
              <span className={styles.clamp}>{first?.body}</span>
              {replies.length > 0 && (
                <span className={styles.replies}>
                  <span className={styles.stack}>
                    {repliers.map(name => (
                      <Avatar key={name ?? ''} name={name} small />
                    ))}
                  </span>
                  <span className={styles.link}>
                    {t('comments.replyCount', { count: replies.length })}
                  </span>
                  <span className={styles.meta}>
                    {t('comments.lastReply', { when: relativeTime(lastOf(thread)) })}
                  </span>
                </span>
              )}
            </span>
          </button>
        )}
      </article>
    );
  };

  return (
    <div className={styles.panel}>
      <section className={styles.main} aria-label={t('comments.title')}>
        <div className={styles.newThread}>
          <CommentTargetPicker
            lead={t('comments.newCommentOn')}
            target={target}
            entityId={entityId}
            records={records}
            fieldAttributes={fieldAttributes}
            locales={locales}
            catalogs={catalogs}
            channels={channels}
            defaultLocale={defaultLocale}
            onChange={setTarget}
          />
          <CommentComposer
            entityId={target.entityId}
            attributeId={target.attributeId}
            locale={target.locale}
            label={newLabel}
            focus={compose}
            submitLabel={t('comments.comment')}
            pending={start.isPending}
            error={start.error}
            disabled={!isComplete(target, attributes)}
            onSubmit={(message, done) => start.mutate({ ...message, target }, { onSuccess: done })}
          />
        </div>

        <div className={styles.filters}>
          <fieldset className={styles.segments} aria-label={t('comments.status')}>
            {statuses.map(item => (
              <button
                key={item.value}
                type="button"
                aria-pressed={status === item.value}
                onClick={() => setStatus(item.value)}
              >
                {item.label} <span className={styles.count}>{item.n}</span>
              </button>
            ))}
          </fieldset>
          <fieldset className={styles.segments} aria-label={t('comments.on')}>
            {kinds.map(item => (
              <button
                key={item.value}
                type="button"
                aria-pressed={kind === item.value}
                onClick={() => setKind(item.value)}
              >
                {item.label} <span className={styles.count}>{item.n}</span>
              </button>
            ))}
          </fieldset>
          <label className={styles.mine}>
            <input
              type="checkbox"
              checked={mine}
              onChange={event => setMine(event.target.checked)}
            />
            {t('comments.mentionsMe')}{' '}
            <span className={styles.count}>{count(inKind.filter(mentionsMe))}</span>
          </label>
          <span className={styles.spacer} />
          {selection === 'all' ? (
            <span className={styles.meta}>{t('comments.newestFirst')}</span>
          ) : (
            <>
              <span className={styles.meta}>{selection === 'record' ? recordTitle : place}</span>
              <Button size="sm" variant="ghost" tone="neutral" onClick={onShowAll}>
                {t('comments.showAllThreads')}
              </Button>
            </>
          )}
        </div>

        <div className={styles.cards}>
          {shown.map(card)}
          {shown.length === 0 && (
            <div className={styles.none}>
              <span>{t('comments.none')}</span>
              <span className={styles.meta}>{t('comments.noneHint')}</span>
            </div>
          )}
        </div>
      </section>

      <aside className={styles.context} aria-label={t('comments.context')}>
        {current !== undefined && (
          <div className={styles.contextBlock}>
            <div className={styles.eyebrow}>{t('comments.commentedOn')}</div>
            <div className={styles.contextTitle}>{titleOf(current)}</div>
            <div className={styles.meta}>
              {[
                kindLabel(current),
                ...(current.attribute_id !== null && variantOf(current.entity_id) !== null
                  ? [variantOf(current.entity_id)]
                  : []),
                ...scopeOf(current)
              ].join(' · ')}
            </div>
            {current.current_value !== null && (
              <div className={styles.valueLine}>
                <span className={styles.eyebrow}>{t('comments.currentValue')}</span>
                <span className={styles.valueText}>
                  {shownValue(current, current.current_value.value)}
                </span>
                <span className={styles.meta}>
                  {t('comments.valueSource', { source: sourceLabel(current.current_value.source) })}
                </span>
                <span className={styles.meta}>
                  {current.current_value.changed
                    ? current.current_value.changed_by === null
                      ? t('comments.changedAfterUnknown', {
                          was: shownValue(current, current.value_when_commented?.value)
                        })
                      : t('comments.changedAfter', {
                          name: current.current_value.changed_by.name,
                          when: relativeTime(current.current_value.changed_at ?? ''),
                          was: shownValue(current, current.value_when_commented?.value)
                        })
                    : t('comments.unchangedSince')}
                </span>
              </div>
            )}
            {current.current_value?.sits != null && (
              <div className={styles.valueLine}>
                <span className={styles.eyebrow}>{t('comments.whereItSits')}</span>
                <ol className={styles.levels}>
                  {[t('common.model'), ...current.current_value.sits.levels].map((name, index) => (
                    <li
                      key={name}
                      className={styles.level}
                      style={{ '--depth': index } as CSSProperties}
                      aria-current={
                        index === current.current_value?.sits?.level ? 'true' : undefined
                      }
                    >
                      {name}
                      {index === current.current_value?.sits?.level && (
                        <span className={styles.meta}> · {t('comments.setHere')}</span>
                      )}
                    </li>
                  ))}
                </ol>
                <span className={styles.meta}>
                  {t('comments.reach', { count: current.current_value.sits.reach })}
                </span>
              </div>
            )}
            <div className={styles.contextActions}>
              <Link
                className={styles.editorLink}
                to="/$workspace/catalog/$entityTypeId/$entityId"
                params={{ workspace, entityTypeId, entityId: current.entity_id }}
                search={{
                  ...(current.locale === '*' ? {} : { locale: current.locale }),
                  ...(current.channel === '*' ? {} : { channel: current.channel }),
                  ...(current.attribute_id === null ? {} : { attribute: current.attribute_id }),
                  comments: current.attribute_id ?? 'record',
                  thread: current.id
                }}
              >
                {t('comments.openInEditor')}
              </Link>
            </div>
            <hr className={styles.rule} />
            <FollowThread thread={current} />
          </div>
        )}
        <hr className={styles.rule} />
        <div className={styles.contextBlock}>
          <div className={styles.contextHeading}>{t('comments.yourNotifications')}</div>
          <fieldset className={styles.segments} aria-label={t('comments.notifyMe')}>
            {(['all', 'mentions', 'nothing'] as const).map(value => (
              <button
                key={value}
                type="button"
                aria-pressed={(level.data?.level ?? 'all') === value}
                disabled={level.data === undefined || setLevel.isPending}
                onClick={() => setLevel.mutate(value)}
              >
                {t(
                  `comments.level${value === 'all' ? 'All' : value === 'mentions' ? 'Mentions' : 'Nothing'}`
                )}
              </button>
            ))}
          </fieldset>
          <span className={styles.meta}>
            {t(`comments.levelHint_${level.data?.level ?? 'all'}`)}{' '}
            <Link to="/$workspace/account" params={{ workspace }}>
              {t('comments.notificationPreferences')}
            </Link>
          </span>
        </div>
      </aside>
    </div>
  );
};
