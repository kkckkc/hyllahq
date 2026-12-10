import type { Attribute } from '@hyllahq/api-types/attributesContract';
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
import { PlusIcon } from '@hyllahq/components/icons';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { useState } from 'react';
import { addLevel, type Levels, removeLevel, setAxes } from './variantLevelsDraft';
import styles from './VariantLevels.module.css';
import pageStyles from './EntityTypesPage.module.css';

const names = (ids: string[], attributes: Attribute[]) =>
  ids.map(id => attributes.find(attribute => attribute.id === id)?.label ?? id).join(', ');

/**
 * The levels of the variant tree of a family: the root, which holds whatever no level owns, and
 * one card per level below it. A card opens the level for editing.
 */
export const VariantLevels = ({
  levels,
  attributes,
  editable,
  onChange
}: {
  levels: Levels;
  /** The attributes of the family */
  attributes: Attribute[];
  editable: boolean;
  onChange: (levels: Levels) => void;
}) => {
  // The index of the level being edited, or `levels.length` for a new one
  const [editing, setEditing] = useState<number | null>(null);
  const owned = levels.flatMap(level => [...level.axes, ...level.attributes]);
  const rootCount = attributes.filter(attribute => !owned.includes(attribute.id)).length;

  return (
    <>
      <div className={styles.levels}>
        <div className={styles.level}>
          <span className={styles.levelNumber}>Level 1</span>
          <span className={styles.levelName}>Root</span>
          <span className={styles.levelAxis}>Shared content</span>
          <span className={styles.levelMeta}>{rootCount} attributes</span>
        </div>
        {levels.map((level, index) => {
          const key = level.axes.join('+');
          const content = (
            <>
              <span className={styles.levelNumber}>Level {index + 2}</span>
              <span className={styles.levelName}>{names(level.axes, attributes)}</span>
              <span className={styles.levelAxis}>Axis: {names(level.axes, attributes)}</span>
              <span className={styles.levelMeta}>
                {level.axes.length + level.attributes.length} attributes
              </span>
            </>
          );
          return editable ? (
            <button
              key={key}
              type="button"
              className={styles.level}
              aria-label={`Edit level ${index + 2}, ${names(level.axes, attributes)}`}
              onClick={() => setEditing(index)}
            >
              {content}
            </button>
          ) : (
            <div key={key} className={styles.level}>
              {content}
            </div>
          );
        })}
        {editable && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            className={styles.add}
            onClick={() => setEditing(levels.length)}
          >
            <PlusIcon /> Add level
          </Button>
        )}
      </div>
      {editing !== null && (
        <LevelDialog
          key={editing}
          levels={levels}
          index={editing}
          attributes={attributes}
          onSave={onChange}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
};

/** An axis tells siblings apart, so it is set once and cannot vary by locale or channel. */
const canBeAxis = (attribute: Attribute) => !attribute.localizable && !attribute.scopable;

const LevelDialog = ({
  levels,
  index,
  attributes,
  onSave,
  onClose
}: {
  levels: Levels;
  index: number;
  attributes: Attribute[];
  onSave: (levels: Levels) => void;
  onClose: () => void;
}) => {
  const existing = levels[index];
  const [axes, setSelected] = useState<string[]>(existing?.axes ?? []);
  const usedElsewhere = levels.flatMap((level, position) => (position === index ? [] : level.axes));
  const candidates = attributes.filter(
    attribute => canBeAxis(attribute) && !usedElsewhere.includes(attribute.id)
  );

  const toggle = (id: string) =>
    setSelected(current =>
      current.includes(id) ? current.filter(existingId => existingId !== id) : [...current, id]
    );

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{existing ? `Level ${index + 2}` : 'New level'}</DialogTitle>
          <DialogDescription>
            The axes tell the variants at this level apart, such as colour or size. Each variant
            sets its own value, and no two siblings can share the same one.
          </DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            onSave(existing ? setAxes(levels, index, axes) : addLevel(levels, axes));
            onClose();
          }}
        >
          <DialogBody>
            {candidates.length === 0 && (
              <span className={pageStyles.muted}>
                No attribute of the family can be an axis. Axes cannot vary by locale or channel.
              </span>
            )}
            <div className={pageStyles.checklist}>
              {candidates.map(attribute => (
                <Checkbox
                  key={attribute.id}
                  checked={axes.includes(attribute.id)}
                  onCheckedChange={() => toggle(attribute.id)}
                >
                  {attribute.label}
                </Checkbox>
              ))}
            </div>
          </DialogBody>
          <DialogActions>
            {existing && index === levels.length - 1 && (
              <Button
                type="button"
                variant="ghost"
                tone="danger"
                onClick={() => {
                  onSave(removeLevel(levels, index));
                  onClose();
                }}
              >
                Remove level
              </Button>
            )}
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={axes.length === 0}>
              {existing ? 'Done' : 'Add level'}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
