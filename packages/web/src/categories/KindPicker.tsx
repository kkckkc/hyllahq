import { t } from '../i18n/i18n';
import styles from './CategoryDialog.module.css';

export type Kind = 'manual' | 'smart';

type Texts = {
  heading: string;
  /** Names the group for assistive technology */
  name: string;
  manual: { title: string; text: string };
  smart: { title: string; text: string };
};

/** Chooses whether products are added to a category by hand or by rules, as two cards. */
export const KindPicker = ({
  kind,
  autoFocus = false,
  texts,
  onChange
}: {
  kind: Kind;
  /** Whether the chosen card has the focus when the dialog opens */
  autoFocus?: boolean;
  /** For something else than a category */
  texts?: Texts;
  onChange: (kind: Kind) => void;
}) => {
  const kinds: { kind: Kind; title: string; text: string }[] = [
    {
      kind: 'manual',
      ...(texts?.manual ?? {
        title: t('categories.kindManual'),
        text: t('categories.kindManualText')
      })
    },
    {
      kind: 'smart',
      ...(texts?.smart ?? { title: t('categories.kindSmart'), text: t('categories.kindSmartText') })
    }
  ];
  return (
    <div className={styles.field}>
      <span className={styles.label}>{texts?.heading ?? t('categories.howProductsGetIn')}</span>
      <div
        role="radiogroup"
        aria-label={texts?.name ?? t('categories.categoryType')}
        className={styles.kinds}
      >
        {kinds.map(option => (
          // biome-ignore lint/a11y/useSemanticElements: a card with a title and text takes the place of a radio button
          <button
            key={option.kind}
            type="button"
            role="radio"
            aria-checked={kind === option.kind}
            // biome-ignore lint/a11y/noAutofocus: otherwise the close button of the dialog has the focus
            autoFocus={autoFocus && kind === option.kind}
            className={styles.kind}
            onClick={() => onChange(option.kind)}
          >
            <span className={styles.dot} aria-hidden="true" />
            <span className={styles.kindText}>
              <span className={styles.kindTitle}>{option.title}</span>
              <span className={styles.muted}>{option.text}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
