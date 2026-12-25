import type { Category } from '@hyllahq/api-types/categoriesContract';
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
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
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
import { newRuleDraft, type RuleDraft, ruleOf } from './ruleDraft';
import { RuleEditor } from './RuleEditor';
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
  const trees = useQuery(categoryTreesQuery(workspace)).data ?? [];
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const [label, setLabel] = useState('');
  const [parent, setParent] = useState(parentId ?? '');
  const { code, setCode } = useCodeDraft(label);
  const [kind, setKind] = useState<Kind>('manual');
  const [changed, setDraft] = useState<RuleDraft | null>(null);
  const draft = changed ?? newRuleDraft(types.find(type => type.can_be_categorized)?.id ?? '');
  const smart = kind === 'smart';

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
      rule: smart ? ruleOf(draft) : null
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
              <section aria-label={t('categories.rulesHeading')} className={styles.rules}>
                <RuleEditor draft={draft} onChange={setDraft} />
              </section>
            ) : (
              <p className={styles.hint}>{t('categories.manualAfterCreate')}</p>
            )}
            <FormError error={error} />
          </div>

          <section aria-label={t('categories.matchingProducts')} className={styles.preview}>
            {smart ? (
              draft.entityTypeId !== '' && (
                <RuleMatches draft={draft} note={t('categories.membershipUpdates')} />
              )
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
