import { t } from '../i18n/i18n';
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
          <span className={styles.levelNumber}>{t('entities.level1')}</span>
          <span className={styles.levelName}>{t('entities.root')}</span>
          <span className={styles.levelAxis}>{t('entities.sharedContent')}</span>
          <span className={styles.levelMeta}>{t('entities.attributes', { rootCount })}</span>
        </div>
        {levels.map((level, index) => {
          const key = level.axes.join('+');
          const content = (
            <>
              <span className={styles.levelNumber}>
                {t('entities.level')} {index + 2}
              </span>
              <span className={styles.levelName}>{names(level.axes, attributes)}</span>
              <span className={styles.levelAxis}>
                {t('entities.axis2', { names: names(level.axes, attributes) })}
              </span>
              <span className={styles.levelMeta}>
                {level.axes.length + level.attributes.length} {t('entities.attributes2')}
              </span>
            </>
          );
          return editable ? (
            <button
              key={key}
              type="button"
              className={styles.level}
              aria-label={t('entities.editLevel', {
                level: index + 2,
                attributes: names(level.axes, attributes)
              })}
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
            <PlusIcon /> {t('entities.addLevel')}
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
          <DialogTitle>
            {existing ? t('channels.level', { level: index + 2 }) : t('entities.newLevel')}
          </DialogTitle>
          <DialogDescription>{t('entities.theAxesTellTheVariants')}</DialogDescription>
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
              <span className={pageStyles.muted}>{t('entities.noAttributeOfTheFamily')}</span>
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
                {t('entities.removeLevel')}
              </Button>
            )}
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={axes.length === 0}>
              {existing ? t('common.done') : t('entities.addLevel')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
