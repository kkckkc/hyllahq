import { BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import type { CategoryWithPath } from '@hyllahq/api-types/categoriesContract';
import type {
  RankedReplacement,
  TaxonomyAffected,
  TaxonomyChange,
  TaxonomyChangeKind,
  TaxonomyRef,
  TaxonomyUpdate
} from '@hyllahq/api-types/taxonomiesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { aiStatusQuery } from '../ai/aiQueries';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { pathText } from './categoryPath';
import { categoryTreesQuery, taxonomyUpdateQuery } from './categoryQueries';
import { CategoryPicker } from './CategoryPicker';
import styles from './CategoryTreesPage.module.css';
import { ChangeListCard } from './ChangeListCard';
import { batchesOf, choiceFor, decisionsOf, keyOf, type Choice } from './taxonomyDecisions';

const KIND_LABELS: Record<TaxonomyChangeKind, () => string> = {
  split: () => t('categories.changeSplit'),
  merged: () => t('categories.changeMerged'),
  replaced: () => t('categories.changeReplaced'),
  removed: () => t('categories.changeRemoved'),
  renamed: () => t('categories.changeRenamed'),
  moved: () => t('categories.changeMoved'),
  added: () => t('categories.changeAdded')
};

const kindLabel = ({ kind, exact }: TaxonomyChange) => {
  if (exact && kind === 'split') return t('categories.changeSplitExact');
  if (exact && kind === 'merged') return t('categories.changeMergedExact');
  return KIND_LABELS[kind]();
};

const Refs = ({ label, refs }: { label: string; refs: TaxonomyRef[] }) => (
  <p>
    <span className={styles.muted}>{label}: </span>
    {refs.length === 0
      ? '—'
      : refs.map(ref => `${pathText(ref.path)} (${ref.external_id})`).join(', ')}
  </p>
);

/** One mapping, or the records' own choices, pointing to a changed category. */
const Decision = ({
  tree,
  name,
  item,
  suggestions,
  listed,
  stillExists,
  choice,
  onChoose
}: {
  tree: string;
  name: string;
  item: TaxonomyAffected;
  suggestions: RankedReplacement[];
  /** The categories the change list names. */
  listed: ReadonlySet<string>;
  stillExists: boolean;
  choice: Choice | undefined;
  onChoose: (choice: Choice) => void;
}) => {
  const [picked, setPicked] = useState<CategoryWithPath | null>(null);
  const source = item.source ? pathText(item.source.path) : t('categories.setOnRecords');
  const options = [
    ...suggestions.map(({ category, score, ai_recommended }) => ({
      target: category.id as string | null,
      label: `${pathText(category.path)} (${category.external_id})`,
      note: [
        ai_recommended ? t('categories.aiRecommended') : '',
        listed.has(category.id)
          ? t('categories.inChangeList')
          : t('categories.match', { percent: Math.round(score * 100) })
      ]
        .filter(Boolean)
        .join(' · ')
    })),
    ...(picked && !suggestions.some(s => s.category.id === picked.id)
      ? [{ target: picked.id as string | null, label: pathText(picked.path), note: '' }]
      : []),
    ...(stillExists
      ? [
          {
            target: null,
            label: t('categories.keep', { category: pathText(item.category.path) }),
            note: ''
          }
        ]
      : [])
  ];
  return (
    <fieldset>
      <legend>
        {source} · {t('categories.productCount', { count: item.products })}
      </legend>
      {options.map(option => (
        <label key={option.target ?? 'keep'} className={styles.inline}>
          <input
            type="radio"
            name={name}
            checked={choice !== undefined && choice.target === option.target}
            onChange={() => onChoose({ target: option.target })}
          />
          {option.label} {option.note && <span className={styles.muted}>{option.note}</span>}
        </label>
      ))}
      <CategoryPicker
        tree={tree}
        label={t('categories.pickAnother')}
        onPick={category => {
          setPicked(category);
          onChoose({ target: category.id });
        }}
      />
    </fieldset>
  );
};

const CategoryDecisions = ({
  update,
  change,
  aiAvailable,
  affected,
  choices,
  onChoose
}: {
  update: TaxonomyUpdate;
  change: TaxonomyChange;
  affected: TaxonomyAffected[];
  aiAvailable: boolean;
  choices: Record<string, Choice>;
  onChoose: (key: string, choice: Choice) => void;
}) => {
  const workspace = useWorkspaceId();
  const category = affected[0]!.category;
  const suggest = useMutation({
    mutationFn: () =>
      api.taxonomyUpdates.suggestReplacements({
        workspace,
        id: update.id,
        change_id: change.id,
        category_id: category.id
      })
  });
  const suggestions =
    suggest.data?.suggestions ??
    affected[0]!.suggestions.map(item => ({
      ...item,
      ai_recommended: false
    }));
  const listed = new Set(change.exact ? change.after.map(ref => ref.id) : []);
  const recommended = suggestions.some(item => item.ai_recommended);
  return (
    <div>
      <h3>{pathText(category.path)}</h3>
      {aiAvailable && !recommended && (
        <Button
          disabled={suggest.isPending}
          aria-label={t('categories.suggestAiFor', { category: pathText(category.path) })}
          onClick={() => suggest.mutate()}
        >
          {suggest.isPending ? t('categories.suggestingAi') : t('categories.suggestAi')}
        </Button>
      )}
      {suggest.error && <p role="alert">{t('categories.suggestAiFailed')}</p>}
      {suggest.isSuccess && !recommended && <p role="status">{t('categories.noAiReplacements')}</p>}
      {affected.map(item => {
        const key = keyOf(item);
        return (
          <Decision
            key={key}
            name={`${change.id}-${key}`}
            tree={update.tree_code}
            item={item}
            suggestions={suggestions}
            listed={listed}
            stillExists={!item.category.retired}
            choice={choiceFor(item, choices)}
            onChoose={choice => onChoose(key, choice)}
          />
        );
      })}
    </div>
  );
};

const Changes = ({ update }: { update: TaxonomyUpdate }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canApply = useCan('data.edit');
  const aiAvailable =
    useQuery(aiStatusQuery(workspace)).data?.providers.some(
      provider => provider.code === BUILT_IN_AI_PROVIDER
    ) ?? false;
  const [affectedOnly, setAffectedOnly] = useState(true);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const decisions = decisionsOf(update, choices);

  const apply = useMutation({
    mutationFn: async () => {
      for (const batch of batchesOf(decisions)) {
        await api.taxonomyUpdates.apply({ workspace, id: update.id, decisions: batch });
      }
    },
    onSuccess: () => setChoices({}),
    // Also after a failure: earlier batches may have been applied
    onSettled: async () => {
      await Promise.all(
        ['taxonomyUpdates', 'categoryMappings', 'categories'].map(key =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      );
    }
  });

  const items = affectedOnly ? update.items.filter(item => item.affected.length > 0) : update.items;

  return (
    <>
      <ChangeListCard
        update={update}
        onChanged={() => {
          setChoices({});
          apply.reset();
        }}
      />
      <p>
        {update.open > 0
          ? t('categories.needDecision', { count: update.open })
          : t('categories.nothingToDecide')}
      </p>
      <div className={styles.inline}>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={affectedOnly}
            onChange={event => setAffectedOnly(event.target.checked)}
          />
          {t('categories.onlyAffected')}
        </label>
        <Button
          disabled={!canApply || decisions.length === 0 || apply.isPending}
          onClick={() => apply.mutate()}
        >
          {t('categories.applyChanges', { count: decisions.length })}
        </Button>
      </div>
      {apply.error && <p role="alert">{errorMessage(apply.error)}</p>}
      {apply.isSuccess && <p role="status">{t('categories.changesApplied')}</p>}
      {items.map(item => (
        <section key={item.id} aria-label={kindLabel(item)}>
          <h2>{kindLabel(item)}</h2>
          <Refs label={t('categories.before')} refs={item.before} />
          <Refs label={t('categories.after')} refs={item.after} />
          {[...Map.groupBy(item.affected, affected => affected.category.id)].map(
            ([id, affected]) => (
              <CategoryDecisions
                key={id}
                update={update}
                change={item}
                affected={affected}
                aiAvailable={aiAvailable}
                choices={choices}
                onChoose={(key, choice) => setChoices(current => ({ ...current, [key]: choice }))}
              />
            )
          )}
        </section>
      ))}
    </>
  );
};

/** What a new version of a taxonomy changed, and moving what pointed to what is gone. */
export const TaxonomyUpdatePage = ({ updateId }: { updateId: string }) => {
  const workspace = useWorkspaceId();
  const update = useQuery(taxonomyUpdateQuery(workspace, updateId));
  const trees = useQuery(categoryTreesQuery(workspace));
  const tree = trees.data?.find(candidate => candidate.code === update.data?.tree_code);

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={tree?.label ?? t('categories.importedTaxonomy')}
        title={
          update.data
            ? t('categories.updateTitle', {
                from: update.data.from_version,
                to: update.data.to_version
              })
            : ''
        }
      />
      {update.error && <p role="alert">{errorMessage(update.error)}</p>}
      {update.data && <Changes update={update.data} />}
    </div>
  );
};
