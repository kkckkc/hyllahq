import type { MigrationReport } from '@hyllahq/api-types/variantDefinitionsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { useState } from 'react';
import styles from './VariantLevels.module.css';

/**
 * Shown when records already use the variant levels: what the change would do to them, and a way
 * to apply it unless something blocks it.
 */
export const VariantMigrationDialog = ({
  report,
  pending,
  onApply,
  onClose
}: {
  report: MigrationReport;
  pending: boolean;
  onApply: (discardMisplacedValues: boolean) => void;
  onClose: () => void;
}) => {
  const [discard, setDiscard] = useState(false);
  const misplaced = report.problems.filter(problem => problem.kind === 'misplaced_value');
  // Misplaced values can be thrown away; every other problem has to be solved first
  const blockedBy = report.problems.filter(problem => problem.kind !== 'misplaced_value');
  const canApply = blockedBy.length === 0 && (misplaced.length === 0 || discard);

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change the variant levels</DialogTitle>
          <DialogDescription>
            {report.entity_count} records use these levels, and the change is applied to all of them
            at once.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {report.problems.length === 0 ? (
            <p>Nothing stored has to change.</p>
          ) : (
            <ul className={styles.problems}>
              {report.problems.map(problem => (
                <li key={`${problem.entity_id}-${problem.kind}-${problem.attribute_id ?? ''}`}>
                  {problem.message}
                </li>
              ))}
            </ul>
          )}
          {misplaced.length > 0 && (
            <Checkbox checked={discard} onCheckedChange={checked => setDiscard(checked === true)}>
              Discard the values that no longer belong to their level
            </Checkbox>
          )}
        </DialogBody>
        <DialogActions>
          <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!canApply || pending} onClick={() => onApply(discard)}>
            Apply to {report.entity_count} records
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};
