import type { AiClassificationKind } from '@hyllahq/api-types/aiContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';
import { providerLabel } from './aiFormat';
import { aiStatusQuery, type ClassifyOptions } from './aiQueries';

/** The providers that can classify, the tree picked and what to suggest: only a family for records that cannot be in categories. */
export const useClassifyDraft = (canBeCategorized: boolean) => {
  const workspace = useWorkspaceId();
  const status = useQuery(aiStatusQuery(workspace));
  const trees = useQuery(categoryTreesQuery(workspace));
  const [picked, setPicked] = useState<ReadonlySet<AiClassificationKind>>(
    new Set(['category', 'family'])
  );
  const kinds: ReadonlySet<AiClassificationKind> = canBeCategorized
    ? picked
    : new Set([...picked].filter(kind => kind !== 'category'));
  const [tree, setTree] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');

  const providers = (status.data?.providers ?? []).filter(provider => provider.classifies);
  const provider = providers.find(candidate => candidate.code === chosen) ?? providers[0];
  const treeList = trees.data ?? [];
  // The master taxonomy until another is picked
  const treeCode =
    tree ?? treeList.find(candidate => candidate.kind === 'master')?.code ?? treeList[0]?.code;

  const options: ClassifyOptions | null =
    provider && kinds.size > 0 && (treeCode !== undefined || !kinds.has('category'))
      ? {
          kinds: [...kinds],
          provider: provider.code,
          ...(kinds.has('category') && treeCode !== undefined ? { tree: treeCode } : {}),
          ...(instructions.trim() === '' ? {} : { instructions: instructions.trim() })
        }
      : null;

  return {
    /** Whether any provider can classify */
    available: providers.length > 0,
    providers,
    provider,
    setProvider: setChosen,
    trees: treeList,
    treeCode,
    setTree,
    canBeCategorized,
    kinds,
    toggleKind: (kind: AiClassificationKind, on: boolean) =>
      setPicked(current => {
        const next = new Set(current);
        if (on) next.add(kind);
        else next.delete(kind);
        return next;
      }),
    instructions,
    setInstructions,
    /** What to send; null until it can be */
    options
  };
};

export const ClassifyFields = ({ draft }: { draft: ReturnType<typeof useClassifyDraft> }) => (
  <>
    <fieldset className={styles.checks} aria-label={t('ai.whatToSuggest')}>
      {draft.canBeCategorized && (
        <Checkbox
          checked={draft.kinds.has('category')}
          onCheckedChange={on => draft.toggleKind('category', on)}
        >
          {t('ai.kindCategories')}
        </Checkbox>
      )}
      <Checkbox
        checked={draft.kinds.has('family')}
        onCheckedChange={on => draft.toggleKind('family', on)}
      >
        {t('ai.kindFamily')}
      </Checkbox>
    </fieldset>
    {draft.kinds.has('category') && draft.trees.length > 0 && (
      <Select
        items={draft.trees.map(tree => ({ value: tree.code, label: tree.label }))}
        value={draft.treeCode ?? null}
        onValueChange={value => draft.setTree(value as string)}
      >
        <SelectTrigger aria-label={t('ai.categoryTree')} size="sm" />
        <SelectContent>
          {draft.trees.map(tree => (
            <SelectItem key={tree.code} value={tree.code}>
              {tree.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )}
    {draft.providers.length > 1 && draft.provider && (
      <Select
        items={draft.providers.map(item => ({
          value: item.code,
          label: providerLabel(item.code, item.label)
        }))}
        value={draft.provider.code}
        onValueChange={value => draft.setProvider(value as string)}
      >
        <SelectTrigger aria-label={t('ai.provider')} size="sm" />
        <SelectContent>
          {draft.providers.map(item => (
            <SelectItem key={item.code} value={item.code}>
              {providerLabel(item.code, item.label)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )}
    <textarea
      className={styles.textarea}
      aria-label={t('ai.instructions')}
      placeholder={t('ai.instructions')}
      maxLength={2000}
      value={draft.instructions}
      onChange={event => draft.setInstructions(event.target.value)}
    />
  </>
);
