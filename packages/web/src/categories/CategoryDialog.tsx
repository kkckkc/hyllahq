import type { Category, CategoryTree } from '@hyllahq/api-types/categoriesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Input } from '@hyllahq/components/Input';
import { type FormEvent, useState } from 'react';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useCodeDraft } from '../lib/CodeField';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { CategoryCriteriaDialog } from './CategoryCriteriaDialog';
import styles from './CategoryDialog.module.css';
import {
  CategoryDialogHeader,
  CodeLine,
  DialogField,
  FormError,
  ParentField
} from './CategoryDialogParts';
import { flattenTree, subtreeIds } from './categoryTreeDraft';
import { NewCategoryDialog } from './NewCategoryDialog';
import { useSave } from './useCategorySave';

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
        <CategoryDialogHeader
          title={tree ? tree.label : t('categories.newCategoryTree')}
          description={t('categories.treesAreIndependentAProduct')}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={styles.body}>
            <DialogField label={t('common.name')}>
              {id => (
                <Input
                  id={id}
                  autoFocus
                  required
                  value={label}
                  onChange={event => setLabel(event.target.value)}
                />
              )}
            </DialogField>
            <CodeLine code={code} locked={locked} onChange={setCode} />
            {!tree && !hasMaster && (
              <Checkbox checked={master} onCheckedChange={checked => setMaster(checked === true)}>
                {t('categories.thisIsTheMasterTaxonomy')}
              </Checkbox>
            )}
            {showCatalog && (
              <DialogField label={t('common.catalog')}>
                {id => (
                  <select
                    id={id}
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
                )}
              </DialogField>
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

/** Creates a category under a parent, or changes an existing one. */
export const CategoryDialog = ({
  treeCode,
  category,
  parentId,
  categories,
  mode = 'rename',
  onClose
}: {
  treeCode: string;
  /** Null to create a new category */
  category: Category | null;
  /** The parent of a new category */
  parentId: string | null;
  categories: Category[];
  /** What an existing category is changed by */
  mode?: 'rename' | 'move' | 'criteria';
  onClose: () => void;
}) => {
  if (!category) {
    return (
      <NewCategoryDialog
        treeCode={treeCode}
        parentId={parentId}
        categories={categories}
        onClose={onClose}
      />
    );
  }
  if (mode === 'criteria') return <CategoryCriteriaDialog category={category} onClose={onClose} />;
  if (mode === 'move') {
    return <MoveCategoryDialog category={category} categories={categories} onClose={onClose} />;
  }
  return <RenameCategoryDialog category={category} onClose={onClose} />;
};

const RenameCategoryDialog = ({
  category,
  onClose
}: {
  category: Category;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const [label, setLabel] = useState(category.label);
  const { save, error } = useSave(async () => {
    if (label !== category.label) {
      await api.categories.update({ workspace, id: category.id, label });
    }
  }, onClose);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <CategoryDialogHeader
          title={t('categories.renameCategory', { category: category.label })}
          description={t('categories.categoriesAreForNavigationMoving')}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={styles.body}>
            <DialogField label={t('common.name')}>
              {id => (
                <Input
                  id={id}
                  autoFocus
                  required
                  value={label}
                  onChange={event => setLabel(event.target.value)}
                />
              )}
            </DialogField>
            <CodeLine code={category.code} locked />
            <FormError error={error} />
          </DialogBody>
          <Footer
            pending={save.isPending}
            disabled={label.trim() === ''}
            submitLabel={t('common.save')}
            onClose={onClose}
          />
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

const MoveCategoryDialog = ({
  category,
  categories,
  onClose
}: {
  category: Category;
  categories: Category[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const [parent, setParent] = useState(category.parent_id ?? '');
  const blocked = subtreeIds(categories, category.id);
  const options = flattenTree(categories).filter(row => !blocked.has(row.category.id));
  const { save, error } = useSave(async () => {
    const parentId = parent === '' ? null : parent;
    if (parentId !== category.parent_id) {
      await api.categories.move({ workspace, id: category.id, parent_id: parentId });
    }
  }, onClose);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <CategoryDialogHeader
          title={t('categories.moveCategory', { category: category.label })}
          description={t('categories.categoriesAreForNavigationMoving')}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={styles.body}>
            <ParentField autoFocus value={parent} options={options} onChange={setParent} />
            <FormError error={error} />
          </DialogBody>
          <Footer
            pending={save.isPending}
            disabled={false}
            submitLabel={t('common.save')}
            onClose={onClose}
          />
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
