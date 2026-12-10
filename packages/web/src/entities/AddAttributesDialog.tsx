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
  description = 'A family has the attributes of the groups you choose, besides those of the base groups of its entity type. The change is kept when you save the family.',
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
          <DialogTitle>Add attributes</DialogTitle>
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
              Cancel
            </Button>
            <Button type="submit">Done</Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
