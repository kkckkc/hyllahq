import { t } from '../i18n/i18n';
import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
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
import { useState } from 'react';
import { GroupChecklist } from './GroupChecklist';

/**
 * Adds the attributes of whole groups to a family. The groups of the entity type are always
 * included, so they are shown checked and locked.
 */
export const AddAttributesDialog = ({
  groups,
  value,
  lockedIds,
  description = t('entities.familyAttributesNote'),
  onApply,
  onClose
}: {
  groups: AttributeGroup[];
  /** Every group of the family, base groups included */
  value: string[];
  lockedIds: string[];
  description?: string;
  onApply: (ids: string[]) => void;
  onClose: () => void;
}) => {
  const [selected, setSelected] = useState(value);

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('entities.addAttributes')}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            onApply(selected);
            onClose();
          }}
        >
          <DialogBody>
            <GroupChecklist
              groups={groups}
              value={selected}
              disabledIds={lockedIds}
              onChange={setSelected}
            />
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.done')}</Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
