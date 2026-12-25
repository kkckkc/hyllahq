import type { Category, CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { entityStatuses } from '@hyllahq/api-types/entitiesContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm, DialogSecondary } from '@hyllahq/components/DialogButtons';
import { CloseIcon } from '@hyllahq/components/icons';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useId, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { readListFilter } from '../catalog/lastListFilter';
import { shownIdentifier } from '../catalog/shownIdentifier';
import { statusLabel } from '../catalog/statusLabel';
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type CategoryException, CategoryExceptions, exceptionIds } from './CategoryExceptions';
import { cleanRule } from './cleanRule';
import { ancestorIds, flattenTree } from './categoryTreeDraft';
import { categoryMembersQuery, categoryTreesQuery, rulePreviewQuery } from './categoryQueries';
import styles from './NewCategoryDialog.module.css';
import { RuleEditor } from './RuleEditor';
import { ruleFromList } from './ruleFromList';
import { useSave } from './useCategorySave';

type Kind = 'manual' | 'smart';

/** What is found of the records the criteria match now: how many, by status, and some of them. */
const Matches = ({
  rule,
  exceptions
}: {
  rule: CategoryRule;
  exceptions: readonly CategoryException[];
}) => {
  const workspace = useWorkspaceId();
  const cleaned = cleanRule(rule);
  const preview = useQuery(
    rulePreviewQuery(workspace, cleaned, {
      pinned_ids: exceptionIds(exceptions, 'pin'),
      excluded_ids: exceptionIds(exceptions, 'exclude')
    })
  );
  const words = criteriaWords(cleaned, useCriteriaNames(cleaned));
  if (preview.error) return <p role="alert">{errorMessage(preview.error)}</p>;
  if (!preview.data) return <p className={styles.muted}>{t('common.loading')}</p>;
  const {
    total,
    pinned_extra: pinned,
    excluded_matches: excluded,
    status_counts: counts,
    sample
  } = preview.data;
  const holds = total + pinned - excluded;
  const keptOut = new Set(exceptionIds(exceptions, 'exclude'));
  const statuses = entityStatuses.filter(status => counts[status] > 0);
  return (
    <>
      <div>
        <div className={styles.count}>
          <span className={styles.number}>{format().number(holds)}</span>
          <span role="status">
            {exceptions.length > 0
              ? t('categories.wouldHold', { count: holds })
              : t('categories.matchesNow', { count: total })}
          </span>
        </div>
        {exceptions.length > 0 && (
          <p className={styles.muted}>
            {[
              t('categories.matchRules', { count: total }),
              t('categories.addedByException', { count: pinned }),
              t('categories.keptOutByException', { count: excluded })
            ].join(' · ')}
          </p>
        )}
      </div>
      {statuses.length > 0 && (
        <ul className={styles.statuses} aria-label={t('common.status')}>
          {statuses.map(status => (
            <li key={status} className={styles.status}>
              <span className={styles.statusDot} data-status={status} aria-hidden="true" />
              {statusLabel(status)} <strong>{format().number(counts[status])}</strong>
            </li>
          ))}
        </ul>
      )}
      <p className={styles.muted}>{t('categories.matchesOn', { criteria: words.join(' · ') })}</p>
      {sample.length > 0 && (
        <section
          className={styles.sampleScroll}
          aria-label={t('categories.matchingRecords')}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: lets the keyboard scroll the list
          tabIndex={0}
        >
          <ul className={styles.sample}>
            {sample.map(item => {
              const name = item.title ?? item.id;
              const identifier = shownIdentifier(item, name);
              return (
                <li key={item.id}>
                  <span className={styles.record}>{name}</span>
                  <span className={styles.details}>
                    {identifier !== name && <span className={styles.mono}>{identifier}</span>}
                    <span className={styles.muted}>{item.family_label}</span>
                    {keptOut.has(item.id) && <span>{t('categories.neverInclude')}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {total > sample.length && (
        <p className={styles.muted}>
          {t('categories.ruleMoreMatches', { count: total - sample.length })}
        </p>
      )}
      <div className={styles.notes}>
        {counts.draft > 0 && <p>{t('categories.matchesDrafts', { count: counts.draft })}</p>}
        <p className={styles.muted}>{t('categories.membershipUpdates')}</p>
      </div>
    </>
  );
};

/** How many records a smart category holds, read as its page does. */
const Holds = ({ category }: { category: Category }) => {
  const workspace = useWorkspaceId();
  const members = useQuery(categoryMembersQuery(workspace, category.id, 'included', 1));
  if (members.error) return <p role="alert">{errorMessage(members.error)}</p>;
  if (!members.data) return <p className={styles.muted}>{t('common.loading')}</p>;
  const { total } = members.data;
  return (
    <div className={styles.count}>
      <span className={styles.number}>{format().number(total)}</span>
      <span role="status">{t('categories.holdsNow', { count: total })}</span>
    </div>
  );
};

/** Fills in the rules from the filters of the record list last visited in this tab. */
const CopyListFilters = ({ onCopy }: { onCopy: (rule: CategoryRule) => void }) => {
  const workspace = useWorkspaceId();
  const hintId = useId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const [listed] = useState(() => readListFilter(workspace));
  const [copied, setCopied] = useState(false);
  const type = types.find(candidate => candidate.id === listed?.entityTypeId);
  const { rule, leftOut } = listed ? ruleFromList(listed) : { rule: null, leftOut: false };
  const usable = type?.can_be_categorized ? rule : null;
  const cannotHold = leftOut ? t('categories.copyFiltersLeftOut') : '';
  const hint =
    type && !type.can_be_categorized
      ? t('categories.copyFiltersType', { type: type.label })
      : !type || !usable
        ? [t('categories.copyFiltersNone'), cannotHold].filter(Boolean).join(' ')
        : copied
          ? [t('categories.copyFiltersDone', { type: type.label }), cannotHold]
              .filter(Boolean)
              .join(' ')
          : '';
  return (
    <div className={styles.copy}>
      <Button
        variant="outline"
        tone="neutral"
        size="sm"
        disabled={!usable}
        aria-describedby={hintId}
        onClick={() => {
          if (!usable) return;
          onCopy(usable);
          setCopied(true);
        }}
      >
        {t('categories.copyFilters')}
      </Button>
      <span id={hintId} role="status" className={styles.muted}>
        {hint}
      </span>
    </div>
  );
};

/** Says that the category is created, and leads on to it or to creating another. */
const CategoryCreated = ({
  category,
  categories,
  onCreateAnother,
  onClose
}: {
  category: Category;
  categories: Category[];
  onCreateAnother: () => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const byId = new Map(categories.map(item => [item.id, item]));
  const above = category.parent_id
    ? [category.parent_id, ...ancestorIds(categories, category.parent_id)].reverse()
    : [];
  const path = [...above.flatMap(id => byId.get(id)?.label ?? []), category.label].join(' › ');

  const open = () => {
    // The page of a category stays mounted when another one opens, and would keep the dialog
    onClose();
    void navigate({
      to: '/$workspace/category-trees/$treeCode/$categoryId',
      params: { workspace, treeCode: category.tree_code, categoryId: category.id }
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('categories.categoryCreated')}</DialogTitle>
        <DialogDescription>{path}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        {category.rule === null ? (
          <p className={styles.muted}>{t('categories.manualEmpty')}</p>
        ) : (
          <Holds category={category} />
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onClose}>{t('common.close')}</DialogCancel>
        <DialogSecondary onClick={onCreateAnother}>{t('categories.createAnother')}</DialogSecondary>
        <DialogConfirm autoFocus onClick={open}>
          {t('categories.openCategory')}
        </DialogConfirm>
      </DialogActions>
    </>
  );
};

type NewCategoryProps = {
  treeCode: string;
  parentId: string | null;
  categories: Category[];
  onClose: () => void;
};

/** Creates a category, and then shows it. */
export const NewCategoryDialog = (props: NewCategoryProps) => {
  const [created, setCreated] = useState<Category | null>(null);
  return (
    <Dialog open onOpenChange={open => !open && props.onClose()}>
      <DialogContent className={created ? undefined : styles.dialog}>
        {created ? (
          <CategoryCreated
            category={created}
            categories={props.categories}
            onCreateAnother={() => setCreated(null)}
            onClose={props.onClose}
          />
        ) : (
          <NewCategoryForm {...props} onCreated={setCreated} />
        )}
      </DialogContent>
    </Dialog>
  );
};

/** A category, as manual or smart, with the records a smart one would hold beside it. */
const NewCategoryForm = ({
  treeCode,
  parentId,
  categories,
  onClose,
  onCreated
}: NewCategoryProps & { onCreated: (category: Category) => void }) => {
  const workspace = useWorkspaceId();
  const nameId = useId();
  const parentField = useId();
  const trees = useQuery(categoryTreesQuery(workspace)).data ?? [];
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const [label, setLabel] = useState('');
  const [parent, setParent] = useState(parentId ?? '');
  const [editingCode, setEditingCode] = useState(false);
  const { code, setCode } = useCodeDraft(label);
  const [kind, setKind] = useState<Kind>('manual');
  const [draft, setDraft] = useState<CategoryRule | null>(null);
  const rule: CategoryRule = draft ?? {
    entity_type_id: types.find(type => type.can_be_categorized)?.id ?? ''
  };
  const smart = kind === 'smart';
  // Counts the copies, as the rule editor starts over with the values of each
  const [copies, setCopies] = useState(0);
  const [exceptions, setExceptions] = useState<CategoryException[]>([]);
  // Where every change must be proposed, that is done on the record
  const mustPropose = useMustPropose().all;
  const canExcept = useCanSomewhere('data.edit') && !mustPropose;

  const parentOptions = flattenTree(categories);
  const byId = new Map(categories.map(category => [category.id, category]));
  const above = parent === '' ? [] : [parent, ...ancestorIds(categories, parent)].reverse();
  const path = [
    ...above.flatMap(id => byId.get(id)?.label ?? []),
    label.trim() === '' ? t('categories.newCategory') : label.trim()
  ].join(' › ');

  const { save, error } = useSave(() => {
    const newParent = parent === '' ? null : parent;
    return api.categories.create({
      workspace,
      tree: treeCode,
      code,
      label,
      parent_id: newParent,
      sort_order: categories.filter(item => item.parent_id === newParent).length,
      rule: smart ? cleanRule(rule) : null,
      pinned_ids: smart ? exceptionIds(exceptions, 'pin') : [],
      excluded_ids: smart ? exceptionIds(exceptions, 'exclude') : []
    });
  }, onCreated);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  const kinds: { kind: Kind; title: string; text: string }[] = [
    { kind: 'manual', title: t('categories.kindManual'), text: t('categories.kindManualText') },
    { kind: 'smart', title: t('categories.kindSmart'), text: t('categories.kindSmartText') }
  ];

  return (
    <>
      <DialogHeader>
        <div className={styles.head}>
          <div>
            <DialogTitle>{t('categories.newCategory')}</DialogTitle>
            <DialogDescription>
              {t('categories.newCategoryIn', {
                tree: trees.find(tree => tree.code === treeCode)?.label ?? treeCode
              })}
            </DialogDescription>
          </div>
          <DialogClose
            render={
              <Button variant="ghost" tone="neutral" size="sm" aria-label={t('common.close')} />
            }
          >
            <CloseIcon />
          </DialogClose>
        </div>
      </DialogHeader>
      <DialogForm onSubmit={submit}>
        <DialogBody className={styles.split}>
          <div className={styles.setup}>
            <div className={styles.basics}>
              <div className={styles.field}>
                <label htmlFor={nameId} className={styles.label}>
                  {t('common.name')}
                </label>
                <Input
                  id={nameId}
                  autoFocus
                  required
                  value={label}
                  placeholder={t('categories.namePlaceholder')}
                  onChange={event => setLabel(event.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor={parentField} className={styles.label}>
                  {t('categories.parent')}
                </label>
                <select
                  id={parentField}
                  className={styles.select}
                  value={parent}
                  onChange={event => setParent(event.target.value)}
                >
                  <option value="">{t('categories.topLevel')}</option>
                  {parentOptions.map(({ category: option, depth }) => (
                    <option key={option.id} value={option.id}>
                      {'  '.repeat(depth)}
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className={styles.identity}>
              <div className={styles.codeLine}>
                <span className={styles.muted}>{t('common.code')}</span>
                {editingCode ? (
                  <Input
                    required
                    className={styles.codeInput}
                    aria-label={t('common.code')}
                    pattern="[a-z][a-z0-9_]*"
                    maxLength={64}
                    value={code}
                    onChange={event => setCode(event.target.value)}
                  />
                ) : (
                  <>
                    <span className={styles.mono}>{code}</span>
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => setEditingCode(true)}
                    >
                      {t('common.edit')}
                    </button>
                  </>
                )}
                <span className={styles.muted}>· {t('categories.codeUsedBy')}</span>
              </div>
              <div className={styles.muted}>
                {t('categories.pathLabel')}: <span className={styles.path}>{path}</span>
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>{t('categories.howProductsGetIn')}</span>
              <div
                role="radiogroup"
                aria-label={t('categories.categoryType')}
                className={styles.kinds}
              >
                {kinds.map(option => (
                  // biome-ignore lint/a11y/useSemanticElements: a card with a title and text takes the place of a radio button
                  <button
                    key={option.kind}
                    type="button"
                    role="radio"
                    aria-checked={kind === option.kind}
                    className={styles.kind}
                    onClick={() => setKind(option.kind)}
                  >
                    <span className={styles.dot} aria-hidden="true" />
                    <span className={styles.kindText}>
                      <span className={styles.kindTitle}>{option.title}</span>
                      <span className={styles.muted}>{option.text}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {smart ? (
              <>
                <section aria-label={t('categories.rulesHeading')} className={styles.rules}>
                  <CopyListFilters
                    onCopy={copied => {
                      setDraft(copied);
                      setCopies(copies + 1);
                    }}
                  />
                  <RuleEditor key={copies} rule={rule} onChange={setDraft} showPreview={false} />
                </section>
                {canExcept && (
                  <CategoryExceptions exceptions={exceptions} onChange={setExceptions} />
                )}
              </>
            ) : (
              <p className={styles.hint}>{t('categories.manualAfterCreate')}</p>
            )}
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </div>

          <section aria-label={t('categories.matchingProducts')} className={styles.preview}>
            {smart ? (
              rule.entity_type_id !== '' && <Matches rule={rule} exceptions={exceptions} />
            ) : (
              <div className={styles.empty}>
                <span className={styles.number}>0</span>
                <span>{t('categories.manualStartCount')}</span>
                <span className={styles.muted}>{t('categories.manualEmpty')}</span>
              </div>
            )}
          </section>
        </DialogBody>
        <DialogActions>
          <span className={`${styles.muted} ${styles.footNote}`}>
            {smart ? t('categories.rulesChangeLater') : ''}
          </span>
          <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
          <DialogConfirm
            type="submit"
            disabled={
              save.isPending ||
              label.trim() === '' ||
              code === '' ||
              (smart && rule.entity_type_id === '')
            }
          >
            {smart ? t('categories.createSmart') : t('common.create')}
          </DialogConfirm>
        </DialogActions>
      </DialogForm>
    </>
  );
};
