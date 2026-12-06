import type { Category, CategoryTree } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Form } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { codeFromLabel } from '../attributes/attributeDraft';
import { errorMessage, WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { flattenTree, subtreeIds } from './categoryTreeDraft';
import styles from './CategoryTreesPage.module.css';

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
  error,
  pending,
  disabled,
  submitLabel,
  onClose
}: {
  error: unknown;
  pending: boolean;
  disabled: boolean;
  submitLabel: string;
  onClose: () => void;
}) => (
  <>
    {error !== null && (
      <p className={dialogStyles.error} role="alert">
        {errorMessage(error)}
      </p>
    )}
    <DialogActions>
      <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" disabled={pending || disabled}>
        {submitLabel}
      </Button>
    </DialogActions>
  </>
);

/** Creates a tree, or renames an existing one. */
export const CategoryTreeDialog = ({
  tree,
  hasMaster,
  channels,
  onClose,
  onCreated
}: {
  /** Null to create a new tree */
  tree: CategoryTree | null;
  hasMaster: boolean;
  channels: { code: string; label: string }[];
  onClose: () => void;
  onCreated?: (code: string) => void;
}) => {
  const [label, setLabel] = useState(tree?.label ?? '');
  const [master, setMaster] = useState(false);
  const [channelCode, setChannelCode] = useState(tree?.channel_code ?? '');
  const code = codeFromLabel(label);

  const { save, error } = useSave(async () => {
    if (tree) {
      await api.categoryTrees.update({
        workspace: WORKSPACE,
        tree: tree.code,
        label,
        channel_code: tree.kind === 'master' ? null : channelCode === '' ? null : channelCode
      });
      return;
    }
    await api.categoryTrees.create({
      workspace: WORKSPACE,
      code,
      label,
      kind: master ? 'master' : 'channel',
      channel_code: master || channelCode === '' ? null : channelCode
    });
    onCreated?.(code);
  }, onClose);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  const showChannel = tree ? tree.kind !== 'master' : !master;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{tree ? tree.label : 'New category tree'}</DialogTitle>
        <DialogDescription>
          Trees are independent. A product can be placed in categories of any number of them.
        </DialogDescription>
        <Form onSubmit={submit}>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input required value={label} onChange={event => setLabel(event.target.value)} />
          </Field>
          <p>
            Code <code>{tree?.code ?? (code || '…')}</code>
            {!tree && ', permanent once created'}
          </p>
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
          {showChannel && (
            <Field>
              <FieldLabel>Channel</FieldLabel>
              <select
                className={styles.select}
                value={channelCode}
                onChange={event => setChannelCode(event.target.value)}
              >
                <option value="">None (for example a retailer taxonomy)</option>
                {channels.map(channel => (
                  <option key={channel.code} value={channel.code}>
                    {channel.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Footer
            error={error}
            pending={save.isPending}
            disabled={label.trim() === '' || (!tree && code === '')}
            submitLabel={tree ? 'Save' : 'Create'}
            onClose={onClose}
          />
        </Form>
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
  const [label, setLabel] = useState(category?.label ?? '');
  const [parent, setParent] = useState(category?.parent_id ?? parentId ?? '');
  const code = codeFromLabel(label);

  const blocked = category ? subtreeIds(categories, category.id) : new Set<string>();
  const parentOptions = flattenTree(categories).filter(row => !blocked.has(row.category.id));

  const { save, error } = useSave(async () => {
    const newParent = parent === '' ? null : parent;
    if (!category) {
      await api.categories.create({
        workspace: WORKSPACE,
        tree: treeCode,
        code,
        label,
        parent_id: newParent,
        sort_order: categories.filter(item => item.parent_id === newParent).length
      });
      return;
    }
    if (label !== category.label) {
      await api.categories.update({ workspace: WORKSPACE, id: category.id, label });
    }
    if (newParent !== category.parent_id) {
      await api.categories.move({ workspace: WORKSPACE, id: category.id, parent_id: newParent });
    }
  }, onClose);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{category ? category.label : 'New category'}</DialogTitle>
        <DialogDescription>
          Categories are for navigation. Moving a category moves everything below it.
        </DialogDescription>
        <Form onSubmit={submit}>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input required value={label} onChange={event => setLabel(event.target.value)} />
          </Field>
          <p>
            Code <code>{category?.code ?? (code || '…')}</code>
            {!category && ', permanent once created'}
          </p>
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
          <Footer
            error={error}
            pending={save.isPending}
            disabled={label.trim() === '' || (!category && code === '')}
            submitLabel={category ? 'Save' : 'Create'}
            onClose={onClose}
          />
        </Form>
      </DialogContent>
    </Dialog>
  );
};
