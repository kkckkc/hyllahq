import type { Category, CategoryTree } from '@hyllahq/api-types/categoriesContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { flattenTree, subtreeIds } from './categoryTreeDraft';
import styles from './CategoryTreesPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const useSave = (mutationFn: () => Promise<unknown>, onClose: () => void) => {
  const queryClient = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const save = useMutation({
    mutationFn,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['categoryTrees'] });
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      onClose();
    },
    onError: setError
  });
  return { save, error };
};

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
    <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
      Cancel
    </Button>
    <Button type="submit" disabled={pending || disabled}>
      {submitLabel}
    </Button>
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
          <DialogTitle>{tree ? tree.label : 'New category tree'}</DialogTitle>
          <DialogDescription>
            Trees are independent. A product can be placed in categories of any number of them.
            Channels choose which trees they use, and a tree in a catalog can only be used by that
            catalog's channels.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Name</FieldLabel>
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
                This is the master taxonomy
              </label>
            )}
            {showCatalog && (
              <Field>
                <FieldLabel>Catalog</FieldLabel>
                <select
                  className={styles.select}
                  value={catalogCode}
                  onChange={event => setCatalogCode(event.target.value)}
                >
                  <option value="">None, shared by the whole workspace</option>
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
            submitLabel={tree ? 'Save' : 'Create'}
            onClose={onClose}
          />
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** Creates a category under a parent, or edits and moves an existing one. */
export const CategoryDialog = ({
  treeCode,
  category,
  parentId,
  categories,
  onClose
}: {
  treeCode: string;
  /** Null to create a new category */
  category: Category | null;
  /** The parent of a new category */
  parentId: string | null;
  categories: Category[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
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
        sort_order: categories.filter(item => item.parent_id === newParent).length
      });
      return;
    }
    if (label !== category.label) {
      await api.categories.update({ workspace, id: category.id, label });
    }
    if (newParent !== category.parent_id) {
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
          <DialogTitle>{category ? category.label : 'New category'}</DialogTitle>
          <DialogDescription>
            Categories are for navigation. Moving a category moves everything below it.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input required value={label} onChange={event => setLabel(event.target.value)} />
            </Field>
            <CodeField code={code} locked={locked} onChange={setCode} />
            <Field>
              <FieldLabel>Parent</FieldLabel>
              <select
                className={styles.select}
                value={parent}
                onChange={event => setParent(event.target.value)}
              >
                <option value="">Top level</option>
                {parentOptions.map(({ category: option, depth }) => (
                  <option key={option.id} value={option.id}>
                    {'  '.repeat(depth)}
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
            <FormError error={error} />
          </DialogBody>
          <Footer
            pending={save.isPending}
            disabled={label.trim() === '' || (!category && code === '')}
            submitLabel={category ? 'Save' : 'Create'}
            onClose={onClose}
          />
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
