import type { Category, SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm, DialogSecondary } from '@hyllahq/components/DialogButtons';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useId, useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCanSomewhere, useMustPropose } from '../auth/workspaceAccess';
import { readListFilter } from '../catalog/lastListFilter';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type CategoryException, CategoryExceptions, exceptionsOf } from './CategoryExceptions';
import { ancestorIds, flattenTree } from './categoryTreeDraft';
import { categoryMembersQuery, categoryTreesQuery } from './categoryQueries';
import styles from './CategoryDialog.module.css';
import {
  CategoryDialogHeader,
  CodeLine,
  DialogField,
  FormError,
  ParentField
} from './CategoryDialogParts';
import { type Kind, KindPicker } from './KindPicker';
import { criteriaOf, draftOf, newRuleDraft, type RuleDraft } from './ruleDraft';
import { RuleEditor } from './RuleEditor';
import { conditionWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { ruleFromList } from './ruleFromList';
import { RuleMatches } from './RuleMatches';
import { useSave } from './useCategorySave';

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
const CopyListFilters = ({ onCopy }: { onCopy: (criteria: SmartCriteria) => void }) => {
  const workspace = useWorkspaceId();
  const hintId = useId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const [listed] = useState(() => readListFilter(workspace));
  const [copied, setCopied] = useState(false);
  const type = types.find(candidate => candidate.id === listed?.entityTypeId);
  const { criteria, leftOut } = listed ? ruleFromList(listed) : { criteria: null, leftOut: [] };
  const usable = type?.can_be_categorized ? criteria : null;
  const names = useCriteriaNames({
    entity_type_id: listed?.entityTypeId ?? '',
    record_filter: { match: 'all', conditions: leftOut }
  });
  const cannotHold =
    leftOut.length > 0
      ? t('categories.copyFiltersLeftOut', {
          conditions: leftOut.map(one => conditionWords(one, names)).join(' · ')
        })
      : '';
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
        {category.criteria === null ? (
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
  const trees = useQuery(categoryTreesQuery(workspace)).data ?? [];
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const attributes = useQuery(attributesQuery(workspace)).data ?? [];
  const [label, setLabel] = useState('');
  const [parent, setParent] = useState(parentId ?? '');
  const { code, setCode } = useCodeDraft(label);
  const [kind, setKind] = useState<Kind>('manual');
  const [changed, setDraft] = useState<RuleDraft | null>(null);
  const draft = changed ?? newRuleDraft(types.find(type => type.can_be_categorized)?.id ?? '');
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
      criteria: smart ? criteriaOf(draft, attributes) : null,
      ...exceptionsOf(smart ? exceptions : [])
    });
  }, onCreated);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <>
      <CategoryDialogHeader
        title={t('categories.newCategory')}
        description={t('categories.newCategoryIn', {
          tree: trees.find(tree => tree.code === treeCode)?.label ?? treeCode
        })}
      />
      <DialogForm onSubmit={submit}>
        <DialogBody className={styles.split}>
          <div className={styles.setup}>
            <div className={styles.basics}>
              <DialogField label={t('common.name')}>
                {id => (
                  <Input
                    id={id}
                    autoFocus
                    required
                    value={label}
                    placeholder={t('categories.namePlaceholder')}
                    onChange={event => setLabel(event.target.value)}
                  />
                )}
              </DialogField>
              <ParentField value={parent} options={parentOptions} onChange={setParent} />
            </div>
            <div className={styles.identity}>
              <CodeLine code={code} locked={false} onChange={setCode} />
              <div className={styles.muted}>
                {t('categories.pathLabel')}: <span className={styles.path}>{path}</span>
              </div>
            </div>

            <KindPicker kind={kind} onChange={setKind} />

            {smart ? (
              <>
                <section aria-label={t('categories.rulesHeading')} className={styles.rules}>
                  <CopyListFilters
                    onCopy={copied => {
                      setDraft(draftOf(copied));
                      setCopies(copies + 1);
                    }}
                  />
                  <RuleEditor
                    key={copies}
                    draft={draft}
                    exceptions={exceptionsOf(exceptions)}
                    onChange={setDraft}
                  />
                </section>
                {canExcept && (
                  <CategoryExceptions
                    exceptions={exceptions}
                    appliesTo={draft.appliesTo}
                    onChange={setExceptions}
                  />
                )}
              </>
            ) : (
              <p className={styles.hint}>{t('categories.manualAfterCreate')}</p>
            )}
            <FormError error={error} />
          </div>

          <section aria-label={t('categories.matchingProducts')} className={styles.preview}>
            {smart ? (
              draft.entityTypeId !== '' && <RuleMatches draft={draft} exceptions={exceptions} />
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
              (smart && draft.entityTypeId === '')
            }
          >
            {smart ? t('categories.createSmart') : t('common.create')}
          </DialogConfirm>
        </DialogActions>
      </DialogForm>
    </>
  );
};
