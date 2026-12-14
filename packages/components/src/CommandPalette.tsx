import { Autocomplete } from '@base-ui/react/autocomplete';
import type { ReactNode } from 'react';
import { useLabels } from './LabelsProvider';
import styles from './CommandPalette.module.css';
import { Dialog, DialogContent } from './Dialog';

export type CommandPaletteItem = {
  id: string;
  label: string;
  description?: ReactNode;
  /** A single character shown in the badge before the label. */
  mark: string;
  tone?: 'view' | 'record' | 'page' | 'action';
  onSelect: () => void;
};

export type CommandPaletteGroup = { title: string; items: CommandPaletteItem[] };

const Key = ({ children }: { children: ReactNode }) => <kbd className={styles.key}>{children}</kbd>;

/**
 * A dialog with a search field over a grouped list of things to do. The caller decides what the
 * query matches: every item of `groups` is shown.
 */
export const CommandPalette = ({
  open,
  onOpenChange,
  query,
  onQueryChange,
  groups,
  placeholder,
  status,
  note
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  groups: CommandPaletteGroup[];
  placeholder?: string;
  /** A line below the results, such as that a search is running; also read out. */
  status?: ReactNode;
  /** A remark at the end of the footer. */
  note?: ReactNode;
}) => {
  const labels = useLabels();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className={styles.palette} aria-label={labels.commandPalette}>
        <Autocomplete.Root
          open
          inline
          mode="none"
          items={groups}
          value={query}
          // Choosing an item would otherwise put its label in the field
          onValueChange={(value, details) => {
            if (details.reason !== 'item-press') onQueryChange(value);
          }}
          autoHighlight="always"
          keepHighlight
          itemToStringValue={(item: CommandPaletteItem) => item.label}
        >
          <div className={styles.search}>
            <Autocomplete.Input
              className={styles.input}
              aria-label={labels.search}
              placeholder={placeholder}
            />
            <button type="button" className={styles.close} onClick={() => onOpenChange(false)}>
              Esc
            </button>
          </div>
          <div className={styles.results}>
            <Autocomplete.List className={styles.list} aria-label={labels.results}>
              {(group: CommandPaletteGroup) => (
                <Autocomplete.Group key={group.title} items={group.items}>
                  <Autocomplete.GroupLabel className={styles.groupLabel}>
                    {group.title}
                  </Autocomplete.GroupLabel>
                  <Autocomplete.Collection>
                    {(item: CommandPaletteItem) => (
                      <Autocomplete.Item
                        key={item.id}
                        value={item}
                        className={styles.item}
                        onClick={() => {
                          onOpenChange(false);
                          item.onSelect();
                        }}
                      >
                        <span className={styles.mark} data-tone={item.tone} aria-hidden="true">
                          {item.mark}
                        </span>
                        <span className={styles.text}>
                          <span className={styles.label}>{item.label}</span>
                          {item.description && (
                            <span className={styles.description}>{item.description}</span>
                          )}
                        </span>
                      </Autocomplete.Item>
                    )}
                  </Autocomplete.Collection>
                </Autocomplete.Group>
              )}
            </Autocomplete.List>
            <Autocomplete.Status className={styles.status}>{status}</Autocomplete.Status>
          </div>
          <div className={styles.footer}>
            <span>
              <Key>↑↓</Key> {labels.moveHint}
            </span>
            <span>
              <Key>↵</Key> {labels.openHint}
            </span>
            <span>
              <Key>&gt;</Key> {labels.actionsHint}
            </span>
            {note && <span className={styles.note}>{note}</span>}
          </div>
        </Autocomplete.Root>
      </DialogContent>
    </Dialog>
  );
};
