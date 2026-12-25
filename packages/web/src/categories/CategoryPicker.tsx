import type { CategoryWithPath } from '@hyllahq/api-types/categoriesContract';
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem
} from '@hyllahq/components/Combobox';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categorySearchQuery } from './categoryQueries';
import { categoryText, pathText } from './categoryPath';

/** Picks a category of a large tree by searching for its name or external id. */
export const CategoryPicker = ({
  tree,
  label,
  autoFocus = false,
  onPick
}: {
  tree: string;
  label: string;
  autoFocus?: boolean;
  onPick: (category: CategoryWithPath) => void;
}) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  const query = text.trim();
  const found = useQuery({
    ...categorySearchQuery(workspace, tree, query),
    enabled: query !== ''
  });

  return (
    <Combobox<CategoryWithPath>
      items={found.data ?? []}
      // The server has searched
      filter={null}
      value={null}
      inputValue={text}
      onInputValueChange={setText}
      onValueChange={category => {
        if (!category) return;
        setText('');
        onPick(category);
      }}
      itemToStringLabel={category => pathText(category.path)}
    >
      <ComboboxInput size="sm" autoFocus={autoFocus} aria-label={label} placeholder={label} />
      <ComboboxContent emptyMessage={query === '' ? t('categories.typeToSearch') : undefined}>
        {(category: CategoryWithPath) => (
          <ComboboxItem key={category.id} value={category}>
            {categoryText(category)}
          </ComboboxItem>
        )}
      </ComboboxContent>
    </Combobox>
  );
};
