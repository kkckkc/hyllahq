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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { CloseIcon } from '@hyllahq/components/icons';
import { Textarea } from '@hyllahq/components/Textarea';
import { useState } from 'react';
import type { DeliveryRuleRow } from '../channels/deliveryRules';
import { t } from '../i18n/i18n';
import styles from './Targets.module.css';

const MAX_VALUES = 100;

const emptyValue = () => ({ id: crypto.randomUUID(), value: '' });

/** The only texts that a field of a delivery may hold. */
export const AllowedValuesDialog = ({
  rule,
  values: initial,
  onSave,
  onClose
}: {
  /** What the rule is known by */
  rule: string;
  values: DeliveryRuleRow['values'];
  onSave: (values: DeliveryRuleRow['values']) => void;
  onClose: () => void;
}) => {
  const [values, setValues] = useState(initial.length > 0 ? initial : [emptyValue()]);
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('targets.ruleControl', { control: t('targets.allowedValues'), rule })}
          </DialogTitle>
          <DialogDescription>{t('targets.allowedValuesHint')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            // Not to the form of the file, which the dialog is opened from
            event.stopPropagation();
            onSave(values.filter(({ value }) => value !== ''));
          }}
        >
          <DialogBody>
            {values.map(({ id, value }, index) => (
              <div key={id} className={styles.allowedValue}>
                <Textarea
                  aria-label={t('targets.allowedValueNumber', { number: index + 1 })}
                  maxLength={500}
                  rows={1}
                  value={value}
                  onChange={event =>
                    setValues(
                      values.map(item =>
                        item.id === id ? { ...item, value: event.target.value } : item
                      )
                    )
                  }
                />
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  aria-label={t('targets.removeAllowedValue', { number: index + 1 })}
                  onClick={() => setValues(values.filter(item => item.id !== id))}
                >
                  <CloseIcon />
                </Button>
              </div>
            ))}
            <div>
              <Button
                variant="outline"
                tone="neutral"
                size="sm"
                disabled={values.length >= MAX_VALUES}
                onClick={() => setValues([...values, emptyValue()])}
              >
                {t('channels.deliveryAddValue')}
              </Button>
            </div>
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit">{t('targets.applyValues')}</DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
