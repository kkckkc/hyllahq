import { MAX_CATEGORY_EXCEPTIONS } from '@hyllahq/api-types/categoriesContract';
import type { QuickSearchItem } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { shownIdentifier } from '../catalog/shownIdentifier';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useQuickSearch } from '../search/quickSearchQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import type { RuleExceptions } from './categoryQueries';
import type { RuleDraft } from './ruleDraft';
import styles from './CategoryExceptions.module.css';

type Kind = 'pin' | 'exclude';

/** A record that is in a smart category, or kept out of it, whatever the rules say. */
export type CategoryException = {
  id: string;
  title: string;
  kind: Kind;
  entityTypeId?: string;
};

export const exceptionIds = (exceptions: readonly CategoryException[], kind: Kind) =>
  exceptions.filter(one => one.kind === kind).map(one => one.id);

/** The exceptions as the API takes them. */
export const exceptionsOf = (exceptions: readonly CategoryException[]): RuleExceptions => ({
  pinned_ids: exceptionIds(exceptions, 'pin'),
  excluded_ids: exceptionIds(exceptions, 'exclude')
});

const identifierOf = ({ id, identifier, title }: QuickSearchItem) =>
  shownIdentifier({ id, ...(identifier === undefined ? {} : { identifier }) }, title);

/** Finds records to always include in a smart category, or never. */
export const CategoryExceptions = ({
  exceptions,
  appliesTo,
  accepts,
  hint = t('categories.exceptionsHint'),
  full,
  onChange
}: {
  exceptions: readonly CategoryException[];
  /** What the rules match, which is what there is to keep out */
  appliesTo: RuleDraft['appliesTo'];
  /** The records that can be chosen, when those are others than for a category */
  accepts?: (item: QuickSearchItem) => boolean;
  hint?: string;
  /** Says that no more can be chosen, instead of a limit for each kind; '' while there is room */
  full?: string;
  onChange: (exceptions: CategoryException[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const [text, setText] = useState('');
  const searchBox = useRef<HTMLInputElement>(null);
  const search = useQuickSearch(workspace, text.trim(), true);
  const items = search.items.filter(
    accepts ?? (item => types.find(type => type.id === item.entity_type_id)?.can_be_categorized)
  );

  const kinds: {
    kind: Kind;
    title: string;
    nameFor: (product: string) => string;
  }[] = [
    {
      kind: 'pin',
      title: t('categories.alwaysInclude'),
      nameFor: product => t('categories.alwaysIncludeProduct', { product })
    },
    {
      kind: 'exclude',
      title: t('categories.neverInclude'),
      nameFor: product => t('categories.neverIncludeProduct', { product })
    }
  ];
  const without = (id: string) => exceptions.filter(one => one.id !== id);
  const isFull = (kind: Kind) =>
    full === undefined
      ? exceptionIds(exceptions, kind).length >= MAX_CATEGORY_EXCEPTIONS
      : full !== '';

  return (
    <section aria-label={t('categories.exceptions')} className={styles.exceptions}>
      <div>
        <div className={styles.title}>{t('categories.exceptions')}</div>
        <p className={styles.muted}>{hint}</p>
      </div>
      <Input
        ref={searchBox}
        type="search"
        autoComplete="off"
        spellCheck={false}
        aria-label={t('categories.findProducts')}
        placeholder={t('categories.findProductsPlaceholder')}
        value={text}
        onChange={event => setText(event.target.value)}
        // Enter is for the search here, not for creating the category
        onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
      />
      {items.length > 0 && (
        <ul className={styles.results} aria-label={t('categories.foundProducts')}>
          {items.map(item => {
            const chosen = exceptions.find(one => one.id === item.id)?.kind;
            return (
              <li key={item.id} className={styles.result}>
                <span className={styles.record}>
                  {item.title} <span className={styles.mono}>{identifierOf(item)}</span>
                  {item.variant && (
                    <span className={styles.variant}>{t('categories.variant')}</span>
                  )}
                </span>
                <span className={styles.choices}>
                  {kinds
                    // Rules match either whole products or variants, so only those can be kept out
                    .filter(
                      ({ kind }) => kind === 'pin' || item.variant === (appliesTo === 'variants')
                    )
                    .map(({ kind, title, nameFor }) => (
                      <Button
                        key={kind}
                        variant={chosen === kind ? 'solid' : 'outline'}
                        tone="neutral"
                        size="sm"
                        aria-label={nameFor(item.title)}
                        aria-pressed={chosen === kind}
                        disabled={chosen !== kind && isFull(kind)}
                        onClick={() =>
                          onChange(
                            chosen === kind
                              ? without(item.id)
                              : [
                                  ...without(item.id),
                                  {
                                    id: item.id,
                                    title: item.title,
                                    kind,
                                    entityTypeId: item.entity_type_id
                                  }
                                ]
                          )
                        }
                      >
                        {title}
                      </Button>
                    ))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className={styles.muted} role="status">
        {search.failed
          ? t('categories.productSearchFailed')
          : text.trim() !== '' && !search.searching && items.length === 0
            ? t('categories.noProductsMatch')
            : search.more
              ? t('categories.moreProductsMatch')
              : ''}
      </p>
      {kinds.map(({ kind, title }) => {
        const chosen = exceptions.filter(one => one.kind === kind);
        return (
          chosen.length > 0 && (
            <div key={kind} className={styles.group}>
              <span className={styles.muted}>{title}</span>
              <ul className={styles.chosen} aria-label={title}>
                {chosen.map(one => (
                  <li key={one.id}>
                    <Button
                      variant="outline"
                      tone="neutral"
                      size="sm"
                      aria-label={t('categories.removeException', { product: one.title })}
                      onClick={() => {
                        onChange(without(one.id));
                        // The button goes away, so the keyboard goes on from the search
                        searchBox.current?.focus();
                      }}
                    >
                      {one.title}
                      <CloseIcon />
                    </Button>
                  </li>
                ))}
              </ul>
              {isFull(kind) && (
                <p className={styles.muted}>
                  {full ?? t('categories.exceptionsFull', { max: MAX_CATEGORY_EXCEPTIONS })}
                </p>
              )}
            </div>
          )
        );
      })}
    </section>
  );
};
