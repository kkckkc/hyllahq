import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { pairSourceOf } from '@hyllahq/api-types/ruleMap';
import { MAX_RULE_PAIRS } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { PlusIcon, TrashIcon } from '@hyllahq/components/icons';
import { useId, useState } from 'react';
import { draftFromValue, type ValueDraft } from '../catalog/valueDraft';
import { ValueInput } from '../catalog/ValueInput';
import { t } from '../i18n/i18n';
import styles from './RulePairs.module.css';
import { RulePairsPaste } from './RulePairsPaste';
import { type PairDraft, pairProblems, withEmptyPair } from './pairDrafts';

/** How many rows are shown at first: each has inputs of its own, which take time to draw */
const SHOWN = 50;

const Side = ({
  attribute,
  label,
  draft,
  onChange
}: {
  attribute: Attribute;
  label: string;
  draft: ValueDraft | null;
  onChange: (draft: ValueDraft) => void;
}) => (
  <ValueInput
    attribute={{ ...attribute, label }}
    draft={draft ?? draftFromValue(attribute, undefined)}
    disabled={false}
    onChange={onChange}
  />
);

/** The table of a rule: what is written for each value, and for the rest. */
export const RulePairs = ({
  source,
  target,
  pairs,
  otherwise,
  onPairs,
  onOtherwise
}: {
  source: Attribute;
  target: Attribute;
  pairs: readonly PairDraft[];
  /** Null when nothing is written for the rest */
  otherwise: ValueDraft | null;
  onPairs: (pairs: PairDraft[]) => void;
  onOtherwise: (otherwise: ValueDraft | null) => void;
}) => {
  const problemsId = useId();
  const [all, setAll] = useState(false);
  const [pasted, setPasted] = useState<string | null>(null);
  const left = pairSourceOf(source);
  const { unfinished, repeated } = pairProblems(pairs, source, target);
  const numbers = pairs.flatMap(({ key }, index) => (repeated.has(key) ? [index + 1] : []));
  const shown = all ? pairs : pairs.slice(0, SHOWN);
  const change = (key: number, next: Partial<PairDraft>) =>
    onPairs(pairs.map(pair => (pair.key === key ? { ...pair, ...next } : pair)));

  return (
    <>
      <section
        className={styles.frame}
        aria-label={t('rules.pairs')}
        aria-describedby={problemsId}
        onPaste={event => {
          const text = event.clipboardData.getData('text');
          // Several cells; anything else goes into the input it was pasted in
          if (!text.includes('\t')) return;
          event.preventDefault();
          setPasted(text);
        }}
      >
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('rules.pairFrom', { name: source.label })}</th>
              <th scope="col">{t('rules.pairTo', { name: target.label })}</th>
              <td />
            </tr>
          </thead>
          <tbody>
            {shown.map((pair, index) => (
              <tr key={pair.key} data-repeated={repeated.has(pair.key) || undefined}>
                <td>
                  <Side
                    attribute={left}
                    label={t('rules.pairCell', { name: source.label, number: index + 1 })}
                    draft={pair.from}
                    onChange={from => change(pair.key, { from })}
                  />
                </td>
                <td>
                  <Side
                    attribute={target}
                    label={t('rules.pairCell', { name: target.label, number: index + 1 })}
                    draft={pair.to}
                    onChange={to => change(pair.key, { to })}
                  />
                </td>
                <td className={styles.remove}>
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    aria-label={t('rules.removePair', { number: index + 1 })}
                    onClick={() => onPairs(pairs.filter(({ key }) => key !== pair.key))}
                  >
                    <TrashIcon />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {pairs.length === 0 && <p className={styles.none}>{t('rules.pairsNone')}</p>}
      </section>
      <div id={problemsId} role="status" className={styles.status}>
        {numbers.length > 0 && (
          <p className={styles.error}>
            {t('rules.pairsRepeated', { numbers: numbers.join(', ') })}
          </p>
        )}
        {unfinished > 0 && (
          <p className={styles.note}>{t('rules.pairsUnfinished', { number: unfinished })}</p>
        )}
      </div>
      <div className={styles.buttons}>
        {shown.length < pairs.length && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setAll(true)}>
            {t('rules.pairsShowAll', { number: pairs.length })}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          disabled={pairs.length >= MAX_RULE_PAIRS}
          onClick={() => {
            // The new row is the last one
            if (pairs.length >= SHOWN) setAll(true);
            onPairs(withEmptyPair(pairs));
          }}
        >
          <PlusIcon />
          {t('rules.addPair')}
        </Button>
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          onClick={() => setPasted('')}
        >
          {t('rules.pasteTitle')}
        </Button>
      </div>
      <p className={styles.note}>
        {source.type === 'multi_select' ? t('rules.pairsHintList') : t('rules.pairsHint')}
      </p>
      <Checkbox
        checked={otherwise !== null}
        onCheckedChange={checked => onOtherwise(checked ? draftFromValue(target, undefined) : null)}
      >
        {t('rules.pairsRest')}
      </Checkbox>
      {otherwise ? (
        <Side
          attribute={target}
          label={t('rules.pairsRestValue')}
          draft={otherwise}
          onChange={onOtherwise}
        />
      ) : (
        <p className={styles.note}>{t('rules.pairsRestHint')}</p>
      )}
      {/* Beside the table, as what is pasted in the dialog would reach the table too */}
      {pasted !== null && (
        <RulePairsPaste
          initial={pasted}
          pairs={pairs}
          source={source}
          target={target}
          onAdd={onPairs}
          onClose={() => setPasted(null)}
        />
      )}
    </>
  );
};
