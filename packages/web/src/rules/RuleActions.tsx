import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { MAX_RULE_ACTIONS } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { PlusIcon } from '@hyllahq/components/icons';
import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { t } from '../i18n/i18n';
import { MoveStatus } from '../lib/MoveButtons';
import { type Direction, useRowMoves } from '../lib/useRowMoves';
import { RuleActionCard } from './RuleActionCard';
import {
  type ActionDraft,
  withChangedAction,
  withEmptyAction,
  withMovedAction,
  writtenBy
} from './ruleDraft';
import styles from './RuleEditorPage.module.css';

/** What a rule does, in the order its actions build on each other, and a button to add more. */
export const RuleActions = ({
  actions,
  attributes,
  locales,
  channels,
  ruleLocales,
  forCatalogs,
  asked,
  problemOf,
  onChange
}: {
  actions: readonly ActionDraft[];
  attributes: readonly Attribute[];
  locales: readonly Locale[];
  channels: readonly Channel[];
  /** The languages the rule is for */
  ruleLocales: readonly string[];
  /** Whether it sets defaults for catalogs, which is all it can do then */
  forCatalogs: boolean;
  /** The attributes the conditions of the rule are about */
  asked: readonly (string | undefined)[];
  /** What the server said is wrong with the action at a place, as the rule stands now */
  problemOf: (index: number) => string | undefined;
  onChange: (actions: ActionDraft[]) => void;
}) => {
  const { container, status, moved } = useRowMoves<HTMLDivElement>(
    actions.map(({ key }) => String(key))
  );
  const addButton = useRef<HTMLButtonElement>(null);
  const added = useRef(false);
  const written = writtenBy(actions, attributes);
  const varies = {
    byLocale: written.some(({ localizable }) => localizable),
    byChannel: written.some(({ scopable }) => scopable)
  };

  // An action that was just added is where the user goes on
  useEffect(() => {
    if (!added.current) return;
    added.current = false;
    container.current?.lastElementChild?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
  });

  const move = ({ key }: ActionDraft, index: number, direction: Direction) => {
    const position = index + (direction === 'up' ? 0 : 2);
    moved(
      String(key),
      direction,
      t('rules.actionMoved', { number: index + 1, position, count: actions.length })
    );
    onChange(withMovedAction(actions, key, direction));
  };

  return (
    <>
      {actions.length > 1 && <p className={styles.note}>{t('rules.actionsHint')}</p>}
      <div ref={container} className={styles.cards}>
        {actions.map((action, index) => (
          <RuleActionCard
            key={action.key}
            action={action}
            number={index + 1}
            count={actions.length}
            attributes={attributes}
            taken={actions.flatMap(other => (other.key === action.key ? [] : other.attributeId))}
            locales={locales}
            channels={channels}
            ruleLocales={ruleLocales}
            forCatalogs={forCatalogs}
            asked={asked}
            varies={varies}
            problem={problemOf(index) ?? action.problem}
            onChange={next => onChange(withChangedAction(actions, action.key, next))}
            onMove={direction => move(action, index, direction)}
            onRemove={() => {
              // At the most actions the button is disabled until this one is gone
              flushSync(() => onChange(actions.filter(({ key }) => key !== action.key)));
              addButton.current?.focus();
            }}
          />
        ))}
      </div>
      <MoveStatus>{status}</MoveStatus>
      <Button
        ref={addButton}
        type="button"
        variant="outline"
        tone="neutral"
        size="sm"
        className={styles.add}
        disabled={actions.length >= MAX_RULE_ACTIONS}
        onClick={() => {
          added.current = true;
          onChange(withEmptyAction(actions));
        }}
      >
        <PlusIcon />
        {t('rules.addAction')}
      </Button>
    </>
  );
};
