import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { ColumnsIcon } from '@hyllahq/components/icons';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useState } from 'react';
import styles from './ColumnChooser.module.css';

export const ColumnChooser = ({
  attributes,
  visible,
  onToggle,
  className
}: {
  attributes: readonly Attribute[];
  /** The ids of the attributes shown */
  visible: readonly string[];
  onToggle: (id: string) => void;
  className?: string;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        tone="neutral"
        size="sm"
        className={className}
        onClick={() => setOpen(true)}
      >
        <ColumnsIcon />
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
            <DialogConfirm onClick={() => setOpen(false)}>{t('common.done')}</DialogConfirm>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </>
  );
};
