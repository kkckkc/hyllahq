import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { useState } from 'react';
import styles from './ColumnChooser.module.css';

export const ColumnChooser = ({
  attributes,
  visible,
  onToggle
}: {
  attributes: readonly Attribute[];
  /** The ids of the attributes shown */
  visible: readonly string[];
  onToggle: (id: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        {t('catalog.columns', { total: visible.length })}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('catalog.columns2')}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className={styles.chooser}>
              {attributes.map(attribute => (
                <Checkbox
                  key={attribute.id}
                  checked={visible.includes(attribute.id)}
                  onCheckedChange={() => onToggle(attribute.id)}
                >
                  {attribute.label}
                </Checkbox>
              ))}
            </div>
          </DialogBody>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>{t('common.done')}</Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </>
  );
};
