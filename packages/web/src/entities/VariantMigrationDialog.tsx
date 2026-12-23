import { t } from '../i18n/i18n';
import type { MigrationReport } from '@hyllahq/api-types/variantDefinitionsContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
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
          <DialogTitle>{t('entities.changeTheVariantLevels')}</DialogTitle>
          <DialogDescription>
            {t('entities.recordsUseTheseLevelsAnd', { entity_count: report.entity_count })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {report.problems.length === 0 ? (
            <p>{t('entities.nothingStoredHasToChange')}</p>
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
              {t('entities.discardTheValuesThatNo')}
            </Checkbox>
          )}
        </DialogBody>
        <DialogActions>
          <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
          <DialogConfirm
            destructive={discard}
            disabled={!canApply || pending}
            onClick={() => onApply(discard)}
          >
            {t('entities.applyToRecords', { entity_count: report.entity_count })}
          </DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};
