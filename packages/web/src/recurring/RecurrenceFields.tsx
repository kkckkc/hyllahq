import { MIN_RECURRING_INTERVAL_MINUTES } from '@hyllahq/api-types/recurringContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { format, t } from '../i18n/i18n';
import { weekdayName } from '../jobs/jobFormat';
import styles from './Recurring.module.css';
import type { RecurrenceDraft } from './recurrenceTime';

const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** When something is repeated, in the time zone of the user, and whether that is always. */
export const RecurrenceFields = ({
  recurrence,
  runUnchanged = false,
  onChange,
  onRunUnchangedChange
}: {
  recurrence: RecurrenceDraft;
  runUnchanged?: boolean;
  onChange: (recurrence: RecurrenceDraft) => void;
  /** Left out when there is no such choice */
  onRunUnchangedChange?: ((runUnchanged: boolean) => void) | undefined;
}) => (
  <div className={styles.fields}>
    <Field>
      <FieldLabel>{t('recurring.howOften')}</FieldLabel>
      <ChoiceSelect
        label={t('recurring.howOften')}
        value={recurrence.type}
        items={[
          { value: 'daily', label: t('recurring.daily') },
          { value: 'weekdays', label: t('recurring.weekdays') },
          { value: 'interval', label: t('recurring.interval') }
        ]}
        onChange={type => onChange({ ...recurrence, type: type as RecurrenceDraft['type'] })}
      />
    </Field>
    {recurrence.type === 'weekdays' && (
      <fieldset className={styles.days}>
        <legend>{t('recurring.days')}</legend>
        {WEEK.map(day => (
          <Checkbox
            key={day}
            checked={recurrence.days.includes(day)}
            onCheckedChange={checked =>
              onChange({
                ...recurrence,
                days: checked
                  ? [...recurrence.days, day]
                  : recurrence.days.filter(one => one !== day)
              })
            }
          >
            {weekdayName(day)}
          </Checkbox>
        ))}
        {recurrence.days.length === 0 && (
          <p className={styles.error} role="alert">
            {t('recurring.chooseDay')}
          </p>
        )}
      </fieldset>
    )}
    {recurrence.type === 'interval' ? (
      <Field>
        <FieldLabel>{t('recurring.minutes')}</FieldLabel>
        <Input
          type="number"
          min={MIN_RECURRING_INTERVAL_MINUTES}
          max={525_600}
          step={1}
          required
          value={recurrence.minutes}
          onChange={event => onChange({ ...recurrence, minutes: event.target.value })}
        />
      </Field>
    ) : (
      <Field>
        <FieldLabel>{t('recurring.time')}</FieldLabel>
        <Input
          type="time"
          required
          value={recurrence.time}
          onChange={event => onChange({ ...recurrence, time: event.target.value })}
        />
        <p className={styles.muted}>{t('recurring.timeHelp', { zone: format().timeZone })}</p>
      </Field>
    )}
    {onRunUnchangedChange && (
      <div>
        <Checkbox checked={runUnchanged} onCheckedChange={onRunUnchangedChange}>
          {t('recurring.runUnchanged')}
        </Checkbox>
        <p className={styles.muted}>{t('recurring.runUnchangedHelp')}</p>
      </div>
    )}
  </div>
);
