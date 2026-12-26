import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { PlusIcon, TrashIcon } from '@hyllahq/components/icons';
import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { ValueDraft } from '../catalog/valueDraft';
import { t } from '../i18n/i18n';
import { ConditionControls, type ControlContext, fieldLabel } from './ConditionControls';
import styles from './ConditionEditor.module.css';
import {
  type Asked,
  type ConditionRow,
  type ConditionTest,
  type FieldChoice,
  type FieldGroup,
  fieldKey,
  nextKey,
  testsFor
} from './conditionRows';

const testLabel = (test: ConditionTest) =>
  ({
    any_of: t('conditions.testAnyOf'),
    none_of: t('conditions.testNoneOf'),
    range: t('conditions.testRange'),
    equals: t('conditions.testEquals'),
    not_equals: t('conditions.testNotEquals'),
    is_empty: t('conditions.testIsEmpty'),
    is_not_empty: t('conditions.testIsNotEmpty')
  })[test];

type RowEvents = {
  onField: (choice: FieldChoice) => void;
  onTest: (test: ConditionTest) => void;
  /** Changes what is asked */
  onAsked: (change: Asked) => void;
  /** Changes what the attribute must equal */
  onValue: (value: ValueDraft) => void;
};

/** One condition: what it is about, how that is tested, and what has to match. */
const Row = ({
  row,
  number,
  note,
  groups,
  tests,
  attribute,
  context,
  onRemove,
  ...events
}: RowEvents & {
  row: ConditionRow;
  /** Its place in the list, from 1 */
  number: number;
  /** Such as how many records it matches alone; undefined until it is known */
  note: string | undefined;
  groups: readonly FieldGroup[];
  tests: readonly ConditionTest[];
  attribute: Attribute | undefined;
  context: ControlContext;
  onRemove: () => void;
}) => {
  const { field } = row;
  const condition =
    field === null
      ? undefined
      : field === 'attribute'
        ? (attribute?.label ?? t('conditions.unknownAttribute'))
        : fieldLabel(field);
  const choices = groups.flatMap(group => group.choices);
  const chosen = fieldKey(row);
  return (
    <fieldset
      className={styles.row}
      data-row={row.key}
      aria-label={
        condition === undefined
          ? t('conditions.rowEmpty', { number })
          : t('conditions.row', { number, condition })
      }
    >
      <div className={styles.rowHead}>
        <select
          className={styles.select}
          aria-label={t('conditions.field')}
          value={chosen}
          onChange={event => {
            const choice = choices.find(one => fieldKey(one) === event.target.value);
            if (choice) events.onField(choice);
          }}
        >
          {condition === undefined ? (
            <option value="" disabled>
              {t('conditions.choose')}
            </option>
          ) : (
            // What is no longer offered still shows in the condition that is about it
            !choices.some(choice => fieldKey(choice) === chosen) && (
              <option value={chosen}>{condition}</option>
            )
          )}
          {groups
            .filter(group => group.choices.length > 0)
            .map(group => (
              <optgroup key={group.label} label={group.label}>
                {group.choices.map(choice => (
                  <option key={fieldKey(choice)} value={fieldKey(choice)}>
                    {choice.label}
                  </option>
                ))}
              </optgroup>
            ))}
        </select>
        {row.test !== undefined && (field !== 'attribute' || attribute) && (
          <select
            className={styles.select}
            aria-label={t('conditions.test')}
            value={row.test}
            onChange={event => events.onTest(event.target.value as ConditionTest)}
          >
            {/* One that is not offered still shows in the condition that has it */}
            {[...(tests.includes(row.test) ? [] : [row.test]), ...tests].map(test => (
              <option key={test} value={test}>
                {testLabel(test)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className={styles.controls}>
        <ConditionControls
          row={row}
          attribute={attribute}
          context={context}
          onChange={events.onAsked}
          onValue={events.onValue}
        />
        {note !== undefined && <span className={styles.note}>{note}</span>}
      </div>
      <Button
        type="button"
        variant="ghost"
        tone="neutral"
        size="sm"
        className={styles.remove}
        aria-label={
          condition === undefined
            ? t('conditions.removeEmpty', { number })
            : t('conditions.remove', { number, condition })
        }
        onClick={onRemove}
      >
        <TrashIcon />
      </Button>
    </fieldset>
  );
};

/** Which records something is about: a row for each condition, and a button to add one. */
export const ConditionEditor = ({
  rows,
  judged,
  noneText,
  maxRows,
  attributes,
  groupsOf,
  testsOf = (row, attribute) => testsFor(row.field, attribute),
  noteOf,
  contextOf,
  onAdd,
  onRemove,
  onField,
  onTest,
  onAsked,
  onValue
}: {
  rows: readonly ConditionRow[];
  /** Says what each condition is held against */
  judged: string;
  /** Says what is included while there are no conditions */
  noneText: string;
  maxRows: number;
  attributes: readonly Attribute[];
  /** What a row can be about, given the others; asked with a key of no row for a new one */
  groupsOf: (key: number) => readonly FieldGroup[];
  /** The tests a row can choose from; those of the field when left out */
  testsOf?: (row: ConditionRow, attribute: Attribute | undefined) => readonly ConditionTest[];
  noteOf: (row: ConditionRow) => string | undefined;
  contextOf: (row: ConditionRow) => ControlContext;
  onAdd: () => void;
  onRemove: (key: number) => void;
} & {
  [Event in keyof RowEvents]?: (key: number, ...given: Parameters<RowEvents[Event]>) => void;
}) => {
  const list = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const added = useRef<number | null>(null);
  const newKey = nextKey(rows);
  const full = rows.length >= maxRows || !groupsOf(newKey).some(group => group.choices.length > 0);

  // A row that was just added is where the user goes on
  useEffect(() => {
    if (added.current === null) return;
    const row = list.current?.querySelector(`[data-row="${added.current}"]`);
    if (!row) return;
    added.current = null;
    row.querySelector('select')?.focus();
  });

  return (
    <>
      <p className={styles.muted}>{judged}</p>
      <div ref={list} className={styles.rows}>
        {rows.map((row, index) => {
          const attribute = attributes.find(one => one.id === row.attributeId);
          return (
            <Row
              key={row.key}
              row={row}
              number={index + 1}
              note={noteOf(row)}
              groups={groupsOf(row.key)}
              tests={testsOf(row, attribute)}
              attribute={attribute}
              context={contextOf(row)}
              onField={choice => onField?.(row.key, choice)}
              onTest={test => onTest?.(row.key, test)}
              onAsked={change => onAsked?.(row.key, change)}
              onValue={value => onValue?.(row.key, value)}
              onRemove={() => {
                // At the most rows the button is disabled until this one is gone
                flushSync(() => onRemove(row.key));
                addButton.current?.focus();
              }}
            />
          );
        })}
        {rows.length === 0 && <p className={styles.muted}>{noneText}</p>}
      </div>
      <Button
        ref={addButton}
        type="button"
        variant="outline"
        tone="neutral"
        size="sm"
        className={styles.add}
        disabled={full}
        onClick={() => {
          added.current = newKey;
          onAdd();
        }}
      >
        <PlusIcon />
        {t('conditions.add')}
      </Button>
    </>
  );
};
