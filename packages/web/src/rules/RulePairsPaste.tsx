import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { MAX_RULE_PAIRS } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Textarea } from '@hyllahq/components/Textarea';
import { useId, useState } from 'react';
import { t } from '../i18n/i18n';
import { pairsFromSheet } from './pairsFromSheet';
import styles from './RulePairs.module.css';
import { type PairDraft, withPairs } from './pairDrafts';

/** How many rows that cannot be read are named */
const SHOWN = 10;

/** Adds pairs copied from a spreadsheet, after saying what was read. */
export const RulePairsPaste = ({
  initial,
  pairs,
  source,
  target,
  onAdd,
  onClose
}: {
  /** What was pasted to open it, if anything */
  initial: string;
  pairs: readonly PairDraft[];
  source: Attribute;
  target: Attribute;
  onAdd: (pairs: PairDraft[]) => void;
  onClose: () => void;
}) => {
  const id = useId();
  const [text, setText] = useState(initial);
  const read = pairsFromSheet(text, source, target);
  const next = withPairs(pairs, read.pairs, source, target);
  const tooMany = next.length > MAX_RULE_PAIRS;
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('rules.pasteTitle')}</DialogTitle>
          <DialogDescription>
            {t('rules.pasteHint', { from: source.label, to: target.label })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className={styles.paste}>
          <label htmlFor={id}>{t('rules.pasteCells')}</label>
          <Textarea
            id={id}
            rows={8}
            spellCheck={false}
            value={text}
            onChange={event => setText(event.target.value)}
          />
          <p role="status" className={styles.note}>
            {text.trim() !== '' &&
              t('rules.pasteRead', { pairs: read.pairs.length, left: read.problems.length })}
          </p>
          {read.problems.length > 0 && (
            <ul className={styles.problems} aria-label={t('rules.pasteLeftOut')}>
              {read.problems.slice(0, SHOWN).map(({ row, message }) => (
                <li key={row}>{t('rules.pasteRow', { row, message })}</li>
              ))}
              {read.problems.length > SHOWN && (
                <li>{t('rules.andMore', { number: read.problems.length - SHOWN })}</li>
              )}
            </ul>
          )}
          {tooMany && (
            <p role="alert" className={styles.error}>
              {t('rules.pairsTooMany', { max: MAX_RULE_PAIRS })}
            </p>
          )}
        </DialogBody>
        <DialogActions>
          <DialogClose render={<Button type="button" variant="ghost" tone="neutral" />}>
            {t('common.cancel')}
          </DialogClose>
          {/* Not a form of its own: it would also submit the rule it is part of */}
          <Button
            type="button"
            disabled={read.pairs.length === 0 || tooMany}
            onClick={() => {
              onAdd(next);
              onClose();
            }}
          >
            {t('rules.pasteAdd')}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};
