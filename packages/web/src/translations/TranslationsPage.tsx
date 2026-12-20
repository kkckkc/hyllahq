import { scopeName } from '../catalog/contentScope';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery } from '../entities/entityTypeQueries';
import type {
  TranslationItem,
  TranslationLanguage,
  TranslationQueueStatus
} from '@hyllahq/api-types/translationsContract';
import { visibleLength } from '@hyllahq/api-types/validation';
import { Button } from '@hyllahq/components/Button';
import { useToast } from '@hyllahq/components/Toast';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type KeyboardEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { TranslationAssistance } from './TranslationAssistance';
import { TranslationJobs } from './TranslationJobs';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  translationLanguagesQuery,
  translationQueueQuery,
  translationsKey,
  useMarkCurrent,
  useSaveTranslation
} from './translationQueries';
import styles from './TranslationsPage.module.css';
import { wordDiff } from './wordDiff';

export type TranslationsSearch = {
  locale?: string;
  status?: Exclude<TranslationQueueStatus, 'todo'>;
};

const STATUSES: { id: TranslationQueueStatus; label: () => string }[] = [
  { id: 'todo', label: () => t('translations.todo') },
  { id: 'missing', label: () => t('translations.missing') },
  { id: 'outdated', label: () => t('translations.outdated') },
  { id: 'in_review', label: () => t('translations.inReview') },
  { id: 'at_service', label: () => t('translations.atService') }
];

/** An item in one language; the drafts and the selection are kept by it. */
const keyOf = (locale: string, item: TranslationItem) =>
  JSON.stringify([locale, item.entity.id, item.attribute.id, item.catalog, item.channel]);

/** The parts of a diff with a key each: where the part starts in the texts. */
const keyedParts = (before: string, after: string) => {
  let offset = 0;
  return wordDiff(before, after).map(part => {
    const key = `${part.kind}:${offset}`;
    offset += part.text.length;
    return { ...part, key };
  });
};

const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

/** The share of a language's values that are translated and up to date, in whole percent. */
export const translatedPercent = (language: TranslationLanguage) => {
  if (language.total === 0) return 100;
  const open = language.missing + language.outdated + language.in_review + language.at_service;
  return Math.floor(((language.total - open) / language.total) * 100);
};

/** Counts characters as the server does: rich text without its markup. */
const lengthOf = (item: TranslationItem, text: string) =>
  item.attribute.type === 'rich_text' ? visibleLength(text) : text.length;

/** The source of an item, with what changed since it was translated when it is outdated. */
const SourceText = ({ item }: { item: TranslationItem }) => {
  const now = textOf(item.source.value);
  if (now === '') return <p className={styles.muted}>{t('translations.noSource')}</p>;
  if (item.previous_source === null) return <div className={styles.source}>{now}</div>;
  return (
    <div className={styles.source}>
      {keyedParts(textOf(item.previous_source.value), now).map(part =>
        part.kind === 'added' ? (
          <ins key={part.key} className={styles.added}>
            {part.text}
          </ins>
        ) : part.kind === 'removed' ? (
          <del key={part.key} className={styles.removed}>
            {part.text}
          </del>
        ) : (
          <span key={part.key}>{part.text}</span>
        )
      )}
    </div>
  );
};

/** Work through what is missing or outdated in one language at a time. */
export const TranslationsPage = ({
  search,
  onSearchChange
}: {
  search: TranslationsSearch;
  onSearchChange: (search: TranslationsSearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const languages = useQuery(translationLanguagesQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const language =
    languages.data?.find(candidate => candidate.locale === search.locale) ?? languages.data?.[0];
  const status: TranslationQueueStatus = search.status ?? 'todo';
  const queue = useInfiniteQuery(translationQueueQuery(workspace, language?.locale, status));
  const save = useSaveTranslation();
  const markCurrent = useMarkCurrent();

  // The item picked in a list; a list without one starts at its top
  const [selected, setSelected] = useState<{ list: string; key: string } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Items handled in a list since it was loaded, left out until it is loaded again
  const [handled, setHandled] = useState<ReadonlySet<string>>(new Set());
  const locale = language?.locale ?? '';
  const list = JSON.stringify([locale, status]);
  const itemKey = (item: TranslationItem) => keyOf(locale, item);
  const listKey = (item: TranslationItem) => JSON.stringify([list, itemKey(item)]);

  const items = (queue.data?.pages.flatMap(page => page.items) ?? []).filter(
    item => !handled.has(listKey(item))
  );
  const picked = selected?.list === list ? selected.key : null;
  const index = Math.max(
    0,
    items.findIndex(item => itemKey(item) === picked)
  );
  const current = items[index];
  const currentKey = current && itemKey(current);
  const draft = current && (drafts[currentKey!] ?? textOf(current.translation));
  const max = current?.attribute.max_length ?? null;
  const length = current && draft !== undefined ? lengthOf(current, draft) : 0;
  const tooLong = max !== null && length > max;
  const inReview = current?.change_request_id != null;
  // A value at a service is translated there; it shows here only to follow it
  const atService = status === 'at_service';
  const busy = save.isPending || markCurrent.isPending;

  const select = (item: TranslationItem | undefined) => {
    if (item) setSelected({ list, key: itemKey(item) });
    // Moving past the end of what is loaded loads the next page
    if (item && items.indexOf(item) >= items.length - 3 && queue.hasNextPage) {
      void queue.fetchNextPage();
    }
  };

  /** Takes the current item off the list and moves to the one after it. */
  const advance = (done: boolean) => {
    if (!current) return;
    const next = items[index + 1] ?? (done ? items[index - 1] : items[0]);
    if (done) {
      setHandled(previous => new Set(previous).add(listKey(current)));
      // The progress is read again now; the lists and records when they are next shown
      void queryClient.invalidateQueries({
        queryKey: [...translationsKey(workspace), 'summary']
      });
      for (const queryKey of [
        [...translationsKey(workspace), 'queue'],
        ['values', workspace],
        ['change-requests', workspace]
      ]) {
        void queryClient.invalidateQueries({ queryKey, refetchType: 'none' });
      }
    }
    select(next);
  };

  const address = () => ({
    locale: language!.locale,
    entity_id: current!.entity.id,
    attribute_id: current!.attribute.id,
    catalog: current!.catalog,
    channel: current!.channel
  });

  const failed = (error: unknown) =>
    toasts.add({
      title: t('translations.couldNotSave'),
      description: errorMessage(error),
      type: 'danger'
    });

  const saveAndNext = () => {
    if (!current || !language || busy || inReview || atService || tooLong) return;
    if (draft === undefined) return;
    if (draft.trim() === '') return;
    save.mutate(
      { ...address(), value: draft },
      {
        onSuccess: result => {
          toasts.add({
            title:
              result.result === 'submitted' ? t('translations.submitted') : t('translations.saved')
          });
          advance(true);
        },
        onError: failed
      }
    );
  };

  const keepAsItIs = () => {
    if (!current || !language || busy) return;
    markCurrent.mutate(address(), {
      onSuccess: () => {
        toasts.add({ title: t('translations.markedCurrent') });
        advance(true);
      },
      onError: failed
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      saveAndNext();
    } else if (event.altKey && event.key === 'ArrowDown') {
      event.preventDefault();
      advance(false);
    } else if (event.altKey && event.key === 'ArrowUp') {
      event.preventDefault();
      select(items[index - 1]);
    }
  };

  const failure = languages.error ?? queue.error;
  const open = language && language.missing + language.outdated;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.dataQuality')}
        title={t('translations.title')}
        subtitle={t('translations.subtitle')}
      >
        {languages.data && languages.data.length > 0 && (
          <fieldset className={styles.languages}>
            <legend className={styles.visuallyHidden}>{t('translations.targetLanguage')}</legend>
            {languages.data.map(candidate => {
              const percent = translatedPercent(candidate);
              const on = candidate.locale === language?.locale;
              return (
                <button
                  key={candidate.locale}
                  type="button"
                  aria-pressed={on}
                  aria-label={t('translations.languageProgress', {
                    locale: candidate.label,
                    percent
                  })}
                  className={styles.language}
                  onClick={() => onSearchChange({ locale: candidate.locale })}
                >
                  <span className={styles.languageTop}>
                    <code>{candidate.locale}</code>
                    <span>{percent}%</span>
                  </span>
                  <span className={styles.bar}>
                    <span className={styles.barFill} style={{ width: `${percent}%` }} />
                  </span>
                </button>
              );
            })}
          </fieldset>
        )}
      </PageHeader>

      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {languages.data?.length === 0 && (
        <p className={styles.muted}>{t('translations.noLanguages')}</p>
      )}

      {language && (
        <>
          <div className={styles.toolbar}>
            <fieldset className={styles.segments}>
              <legend className={styles.visuallyHidden}>{t('translations.show')}</legend>
              {STATUSES.map(option => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={status === option.id}
                  className={styles.segment}
                  onClick={() =>
                    onSearchChange({
                      locale: language.locale,
                      ...(option.id === 'todo' ? {} : { status: option.id })
                    })
                  }
                >
                  {option.label()}
                </button>
              ))}
            </fieldset>
            <span className={styles.muted}>
              {t('translations.leftToDo', {
                count: open,
                total: language.total,
                locale: language.label
              })}
            </span>
          </div>

          <div className={styles.workspace}>
            <nav aria-label={t('translations.queue')} className={styles.queue}>
              {items.map(item => (
                <button
                  key={itemKey(item)}
                  type="button"
                  aria-current={item === current ? 'true' : undefined}
                  className={styles.queueItem}
                  onClick={() => select(item)}
                >
                  <span className={styles.queueTitle}>{item.entity.title}</span>
                  <span
                    className={styles.tag}
                    data-status={
                      atService ? 'service' : item.change_request_id ? 'review' : item.status
                    }
                  >
                    {atService
                      ? t('translations.atService')
                      : item.change_request_id
                        ? t('translations.inReview')
                        : item.status === 'outdated'
                          ? t('translations.outdated')
                          : t('translations.missing')}
                  </span>
                  <span className={styles.queueField}>
                    {item.attribute.label} · {scopeName(item, catalogs.data, channels.data)}
                  </span>
                </button>
              ))}
              {queue.hasNextPage && (
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  disabled={queue.isFetchingNextPage}
                  onClick={() => void queue.fetchNextPage()}
                >
                  {t('translations.loadMore')}
                </Button>
              )}
              {queue.data && items.length === 0 && (
                <p className={styles.muted}>{t('translations.nothingLeft')}</p>
              )}
              {queue.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
            </nav>

            {current && draft !== undefined && (
              <section
                aria-label={t('translations.translate')}
                className={styles.editor}
                onKeyDown={onKeyDown}
              >
                <div className={styles.heading}>
                  <Link
                    to="/$workspace/catalog/$entityTypeId/$entityId"
                    params={{
                      workspace,
                      entityTypeId: current.entity.entity_type_id,
                      entityId: current.entity.id
                    }}
                    className={styles.record}
                  >
                    {current.entity.title}
                  </Link>
                  <span className={styles.muted}>·</span>
                  <span>{current.attribute.label}</span>
                  <span className={styles.muted}>
                    {scopeName(current, catalogs.data, channels.data)}
                  </span>
                </div>

                <div className={styles.block}>
                  <span className={styles.label}>
                    <code>{current.source.locale}</code> {t('translations.sourceLabel')}
                    {current.previous_source !== null && (
                      <span className={styles.tag} data-status="outdated">
                        {t('translations.changedSinceTranslation')}
                      </span>
                    )}
                  </span>
                  <SourceText item={current} />
                </div>

                <label className={styles.block}>
                  <span className={styles.label}>
                    <code>{language.locale}</code> {t('translations.translationLabel')}
                    {max !== null && (
                      <span className={styles.count} data-over={tooLong || undefined}>
                        {t('translations.characterCount', { count: length, max })}
                      </span>
                    )}
                  </span>
                  <textarea
                    // biome-ignore lint/a11y/noAutofocus: the editor is where the user types next
                    autoFocus
                    key={currentKey}
                    className={styles.textarea}
                    lang={language.locale}
                    rows={5}
                    value={draft}
                    readOnly={inReview || atService}
                    aria-invalid={tooLong || undefined}
                    onChange={event =>
                      setDrafts(previous => ({ ...previous, [currentKey!]: event.target.value }))
                    }
                  />
                </label>
                {tooLong && (
                  <p className={styles.error} role="alert">
                    {t('translations.tooLong', { max })}
                  </p>
                )}
                {current.translation === null && draft === '' && (
                  <p className={styles.muted}>
                    {t('translations.fallbackHint', {
                      locale: language.locale,
                      source: current.source.locale
                    })}
                  </p>
                )}

                {atService ? (
                  <p className={styles.muted}>{t('translations.withService')}</p>
                ) : inReview ? (
                  <p className={styles.muted}>
                    {t('translations.waitingForApproval')}{' '}
                    <Link to="/$workspace/changes" params={{ workspace }} search={{ view: 'all' }}>
                      {t('translations.openChanges')}
                    </Link>
                  </p>
                ) : (
                  <div className={styles.actions}>
                    <Button onClick={saveAndNext} disabled={busy || tooLong || draft.trim() === ''}>
                      {t('translations.saveAndNext')}
                    </Button>
                    <Button variant="ghost" tone="neutral" onClick={() => advance(false)}>
                      {t('translations.skip')}
                    </Button>
                    {index > 0 && (
                      <Button
                        variant="ghost"
                        tone="neutral"
                        onClick={() => select(items[index - 1])}
                      >
                        {t('translations.previous')}
                      </Button>
                    )}
                    {current.status === 'outdated' && (
                      <Button variant="ghost" tone="neutral" disabled={busy} onClick={keepAsItIs}>
                        {t('translations.stillCorrect')}
                      </Button>
                    )}
                  </div>
                )}
                <p className={styles.hint}>{t('translations.keyboardHint')}</p>
                {language.review_translations && (
                  <p className={styles.hint}>
                    {t('translations.reviewHint', { locale: language.label })}
                  </p>
                )}
              </section>
            )}
            {current && (
              <TranslationAssistance
                address={address()}
                readOnly={inReview || atService}
                onUse={translation =>
                  setDrafts(previous => ({ ...previous, [currentKey!]: translation }))
                }
              />
            )}
          </div>

          <TranslationJobs language={language} />
        </>
      )}
    </div>
  );
};
