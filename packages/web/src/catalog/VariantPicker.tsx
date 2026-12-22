import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { Button } from '@hyllahq/components/Button';
import { ChevronDownIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { Popover, PopoverContent, PopoverTrigger } from '@hyllahq/components/Popover';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './VariantPicker.module.css';
import { VariantTreeLinks } from './VariantTreeLinks';
import { variantLabel } from './variantTree';

/** More records than this get a filter in the tree. */
const FILTER_FROM = 12;

type Kind = 'root' | 'intermediate' | 'leaf';

/** Where in the tree a record is, by its level in the variant definition. */
const kindOf = (level: number, levels: number): Kind =>
  level === 0 ? 'root' : level >= levels ? 'leaf' : 'intermediate';

const kindNames: Record<Kind, () => string> = {
  root: () => t('catalog.variantKindRoot'),
  intermediate: () => t('catalog.variantKindIntermediate'),
  leaf: () => t('catalog.variantKindLeaf')
};

/**
 * Which record of a variant tree is shown: a button named after the variant, coloured by whether
 * it is the root, in between or a leaf, that opens the tree to switch.
 */
export const VariantPicker = ({
  entityTypeId,
  entityId,
  items,
  levels,
  attributes,
  unsaved
}: {
  entityTypeId: string;
  entityId: string;
  items: readonly EntityTreeItem[];
  /** How many levels of variants the definition has below the root */
  levels: number;
  attributes: readonly Attribute[];
  /** Whether switching would lose changes that are not saved */
  unsaved: boolean;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const current = items.find(item => item.id === entityId);
  if (!current) return null;
  const kind = kindOf(current.level, levels);
  const name =
    kind === 'root'
      ? t('catalog.variantRoot')
      : variantLabel(current, items, attributes).replaceAll(' · ', ', ');
  return (
    <>
      <Popover
        open={open}
        onOpenChange={next => {
          setOpen(next);
          if (!next) setFilter('');
        }}
      >
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              tone="neutral"
              className={styles.trigger}
              data-kind={kind}
              aria-label={t('catalog.variantButton', { name, kind: kindNames[kind]() })}
              title={kindNames[kind]()}
            />
          }
        >
          <span className={styles.caption}>{t('catalog.variantCaption')}</span>
          <span className={styles.name}>{name}</span>
          <ChevronDownIcon />
        </PopoverTrigger>
        <PopoverContent align="end" className={styles.popup}>
          <nav aria-label={t('catalog.variantTree')} className={styles.tree}>
            {items.length > FILTER_FROM && (
              <Input
                type="search"
                autoComplete="off"
                aria-label={t('catalog.filterVariants')}
                placeholder={t('catalog.filterVariants')}
                value={filter}
                onChange={event => setFilter(event.target.value)}
              />
            )}
            <VariantTreeLinks
              entityTypeId={entityTypeId}
              entityId={entityId}
              items={items}
              attributes={attributes}
              filter={filter}
              onNavigate={(event, id) => {
                if (id === entityId) {
                  event.preventDefault();
                  setOpen(false);
                } else if (unsaved) {
                  event.preventDefault();
                  setSwitchTo(id);
                } else {
                  setOpen(false);
                }
              }}
            />
          </nav>
        </PopoverContent>
      </Popover>
      <ConfirmDialog
        open={switchTo !== null}
        title={t('catalog.switchVariant')}
        description={t('catalog.switchVariantDiscards')}
        pending={false}
        confirmLabel={t('catalog.discardAndSwitch')}
        onConfirm={() => {
          const id = switchTo;
          setSwitchTo(null);
          setOpen(false);
          if (id !== null) {
            void navigate({
              to: '/$workspace/catalog/$entityTypeId/$entityId',
              params: { workspace, entityTypeId, entityId: id }
            });
          }
        }}
        onClose={() => setSwitchTo(null)}
      />
    </>
  );
};
