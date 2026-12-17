import type { CategoryWithPath } from '@hyllahq/api-types/categoriesContract';
import type {
  TaxonomyAffected,
  TaxonomyChangeKind,
  TaxonomyRef,
  TaxonomyUpdate
} from '@hyllahq/api-types/taxonomiesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
import { decisionsOf, keyOf, type Choice } from './taxonomyDecisions';

const KIND_LABELS: Record<TaxonomyChangeKind, () => string> = {
  split: () => t('categories.changeSplit'),
  merged: () => t('categories.changeMerged'),
  removed: () => t('categories.changeRemoved'),
  renamed: () => t('categories.changeRenamed'),
  moved: () => t('categories.changeMoved'),
  added: () => t('categories.changeAdded')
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
  stillExists,
  choice,
  onChoose
}: {
  tree: string;
  name: string;
  item: TaxonomyAffected;
  stillExists: boolean;
  choice: Choice | undefined;
  onChoose: (choice: Choice) => void;
}) => {
  const [picked, setPicked] = useState<CategoryWithPath | null>(null);
  const source = item.source ? pathText(item.source.path) : t('categories.setOnRecords');
  const options = [
    ...item.suggestions.map(({ category, score }) => ({
      target: category.id as string | null,
      label: `${pathText(category.path)} (${category.external_id})`,
      note: t('categories.match', { percent: Math.round(score * 100) })
    })),
    ...(picked && !item.suggestions.some(s => s.category.id === picked.id)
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

const Changes = ({ update }: { update: TaxonomyUpdate }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canApply = useCan('data.edit');
  const [affectedOnly, setAffectedOnly] = useState(true);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const decisions = decisionsOf(update, choices);

  const apply = useMutation({
    mutationFn: () => api.taxonomyUpdates.apply({ workspace, id: update.id, decisions }),
    onSuccess: async () => {
      setChoices({});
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
      {apply.data && <p role="status">{t('categories.changesApplied')}</p>}
      {items.map(item => (
        <section key={item.id} aria-label={KIND_LABELS[item.kind]()}>
          <h2>{KIND_LABELS[item.kind]()}</h2>
          <Refs label={t('categories.before')} refs={item.before} />
          <Refs label={t('categories.after')} refs={item.after} />
          {item.affected.map(affected => {
            const key = keyOf(affected);
            return (
              <Decision
                key={key}
                name={`${item.id}-${key}`}
                tree={update.tree_code}
                item={affected}
                stillExists={!affected.category.retired}
                choice={choices[key]}
                onChoose={choice => setChoices(current => ({ ...current, [key]: choice }))}
              />
            );
          })}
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
