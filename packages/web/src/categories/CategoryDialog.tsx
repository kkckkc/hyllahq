import { t } from '../i18n/i18n';
import type { Category, CategoryTree } from '@hyllahq/api-types/categoriesContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import type { CategoryRule } from '@hyllahq/api-types/categoriesContract';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { NewCategoryDialog } from './NewCategoryDialog';
import { RuleEditor } from './RuleEditor';
import { useSave } from './useCategorySave';
import { cleanRule } from './cleanRule';
import { flattenTree, subtreeIds } from './categoryTreeDraft';
import styles from './CategoryTreesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const Footer = ({
  pending,
  disabled,
  submitLabel,
  onClose
}: {
  pending: boolean;
  disabled: boolean;
  submitLabel: string;
  onClose: () => void;
}) => (
  <DialogActions>
    <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
    <DialogConfirm type="submit" disabled={pending || disabled}>
      {submitLabel}
    </DialogConfirm>
  </DialogActions>
);

const FormError = ({ error }: { error: unknown }) =>
  error !== null && (
    <p className={dialogStyles.error} role="alert">
      {errorMessage(error)}
    </p>
  );

/** Creates a tree, or renames an existing one. */
export const CategoryTreeDialog = ({
  tree,
  hasMaster,
  catalogs,
  onClose,
  onCreated
}: {
  /** Null to create a new tree */
  tree: CategoryTree | null;
  hasMaster: boolean;
  catalogs: { code: string; label: string }[];
  onClose: () => void;
  onCreated?: (code: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const [label, setLabel] = useState(tree?.label ?? '');
  const [master, setMaster] = useState(false);
  const [catalogCode, setCatalogCode] = useState(tree?.catalog_code ?? '');
  const { code, setCode, locked } = useCodeDraft(label, tree?.code);

  const { save, error } = useSave(async () => {
    if (tree) {
      await api.categoryTrees.update({
        workspace,
        tree: tree.code,
        label,
        catalog_code: tree.kind === 'master' || catalogCode === '' ? null : catalogCode
      });
      return;
    }
    await api.categoryTrees.create({
      workspace,
      code,
      label,
      kind: master ? 'master' : 'channel',
      catalog_code: master || catalogCode === '' ? null : catalogCode
    });
    onCreated?.(code);
  }, onClose);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  const showCatalog = catalogs.length > 0 && (tree ? tree.kind !== 'master' : !master);

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tree ? tree.label : t('categories.newCategoryTree')}</DialogTitle>
          <DialogDescription>{t('categories.treesAreIndependentAProduct')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            {!tree && !hasMaster && (
              <label className={styles.inline}>
                <input
                  type="checkbox"
                  checked={master}
                  onChange={event => setMaster(event.target.checked)}
                />
                {t('categories.thisIsTheMasterTaxonomy')}
              </label>
            )}
            {showCatalog && (
              <Field>
                <FieldLabel>{t('common.catalog')}</FieldLabel>
                <select
                  className={styles.select}
                  value={catalogCode}
                  onChange={event => setCatalogCode(event.target.value)}
                >
                  <option value="">{t('categories.noneSharedByTheWhole')}</option>
                  {catalogs.map(catalog => (
                    <option key={catalog.code} value={catalog.code}>
                      {catalog.label}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <FormError error={error} />
          </DialogBody>
          <Footer
            pending={save.isPending}
            disabled={label.trim() === '' || (!tree && code === '')}
            submitLabel={tree ? t('common.save') : t('common.create')}
            onClose={onClose}
          />
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** Creates a category under a parent, or renames or moves an existing one. */
export const CategoryDialog = (props: CategoryDialogProps) =>
  props.category ? (
    <ChangeCategoryDialog {...props} />
  ) : (
    <NewCategoryDialog
      treeCode={props.treeCode}
      parentId={props.parentId}
      categories={props.categories}
      onClose={props.onClose}
    />
  );

type CategoryDialogProps = {
  treeCode: string;
  /** Null to create a new category */
  category: Category | null;
  /** The parent of a new category */
  parentId: string | null;
  categories: Category[];
  /** What an existing category is changed by; both when left out */
  mode?: 'rename' | 'move' | 'criteria';
  onClose: () => void;
};

const ChangeCategoryDialog = ({
  treeCode,
  category,
  parentId,
  categories,
  mode,
  onClose
}: {
  treeCode: string;
  /** Null to create a new category */
  category: Category | null;
  /** The parent of a new category */
  parentId: string | null;
  categories: Category[];
  /** What an existing category is changed by; both when left out */
  mode?: 'rename' | 'move' | 'criteria';
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const renames = mode === undefined || mode === 'rename';
  const moves = mode === undefined || mode === 'move';
  const defines = mode === 'criteria' || (mode === undefined && !category);
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const [smart, setSmart] = useState(category?.rule != null);
  const [draft, setDraft] = useState<CategoryRule | null>(category?.rule ?? null);
  const rule: CategoryRule = draft ?? {
    entity_type_id: types.find(type => type.can_be_categorized)?.id ?? ''
  };
  const [label, setLabel] = useState(category?.label ?? '');
  const [parent, setParent] = useState(category?.parent_id ?? parentId ?? '');
  const { code, setCode, locked } = useCodeDraft(label, category?.code);

  const blocked = category ? subtreeIds(categories, category.id) : new Set<string>();
  const parentOptions = flattenTree(categories).filter(row => !blocked.has(row.category.id));

  const { save, error } = useSave(async () => {
    const newParent = parent === '' ? null : parent;
    if (!category) {
      await api.categories.create({
        workspace,
        tree: treeCode,
        code,
        label,
        parent_id: newParent,
        sort_order: categories.filter(item => item.parent_id === newParent).length,
        rule: smart ? cleanRule(rule) : null
      });
      return;
    }
    if (defines) {
      await api.categories.update({
        workspace,
        id: category.id,
        rule: smart ? cleanRule(rule) : null
      });
    }
    if (renames && label !== category.label) {
      await api.categories.update({ workspace, id: category.id, label });
    }
    if (moves && newParent !== category.parent_id) {
      await api.categories.move({
        workspace,
        id: category.id,
        parent_id: newParent
      });
    }
  }, onClose);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {!category
              ? t('categories.newCategory')
              : mode === 'rename'
                ? t('categories.renameCategory', { category: category.label })
                : mode === 'move'
                  ? t('categories.moveCategory', { category: category.label })
                  : mode === 'criteria'
                    ? t('categories.criteriaOf', { category: category.label })
                    : category.label}
          </DialogTitle>
          <DialogDescription>{t('categories.categoriesAreForNavigationMoving')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {renames && (
              <Field>
                <FieldLabel>{t('common.name')}</FieldLabel>
                <Input required value={label} onChange={event => setLabel(event.target.value)} />
              </Field>
            )}
            {renames && <CodeField code={code} locked={locked} onChange={setCode} />}
            {moves && (
              <Field>
                <FieldLabel>{t('categories.parent')}</FieldLabel>
                <select
                  className={styles.select}
                  value={parent}
                  onChange={event => setParent(event.target.value)}
                >
                  <option value="">{t('categories.topLevel')}</option>
                  {parentOptions.map(({ category: option, depth }) => (
                    <option key={option.id} value={option.id}>
                      {'  '.repeat(depth)}
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {defines && (
              <>
                <label className={styles.inline}>
                  <input
                    type="checkbox"
                    checked={smart}
                    onChange={event => setSmart(event.target.checked)}
                  />
                  {t('categories.smartByCriteria')}
                </label>
                {smart && <RuleEditor rule={rule} onChange={setDraft} />}
              </>
            )}
            <FormError error={error} />
          </DialogBody>
          <Footer
            pending={save.isPending}
            disabled={
              (renames && label.trim() === '') ||
              (!category && code === '') ||
              (smart && defines && rule.entity_type_id === '')
            }
            submitLabel={category ? t('common.save') : t('common.create')}
            onClose={onClose}
          />
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
