import { t } from '../i18n/i18n';
import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import { Input } from '@hyllahq/components/Input';
import { useId, useState } from 'react';
import { type CodeProblem, codeProblem, type DraftSection } from './proposalDraft';
import styles from './SuggestModelPage.module.css';

export const ExistingBadge = ({ existing }: { existing: boolean }) => (
  <span className={styles.badge} data-existing={existing}>
    {existing ? t('modelProposals.existing') : t('modelProposals.new')}
  </span>
);

/**
 * The code of a proposed item. It is taken over when the field is left, as what refers to the item
 * follows it: a code that is half typed could be that of something else.
 */
export const CodeInput = ({
  draft,
  section,
  index,
  onRename
}: {
  draft: ModelDraft;
  section: DraftSection;
  index: number;
  onRename: (code: string) => void;
}) => {
  const errorId = useId();
  const { code, label, existing } = draft[section][index]!;
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<CodeProblem | null>(null);
  if (existing) return <code className={styles.muted}>{code}</code>;

  const commit = () => {
    if (typed === null) return;
    const next = typed.trim();
    const found = codeProblem(draft, section, index, next);
    setProblem(found);
    // A code that cannot be used is put back, so that what is shown is what is created
    setTyped(null);
    if (found === null && next !== code) onRename(next);
  };
  return (
    <div className={styles.code}>
      <Input
        size="sm"
        aria-label={t('modelProposals.codeOf', { item: label })}
        aria-describedby={problem === null ? undefined : errorId}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        maxLength={64}
        value={typed ?? code}
        onChange={event => {
          setTyped(event.target.value);
          setProblem(null);
        }}
        onBlur={commit}
      />
      {problem !== null && (
        <span id={errorId} className={styles.error} role="alert">
          {problem === 'taken' ? t('modelProposals.codeTaken') : t('modelProposals.codeInvalid')}
        </span>
      )}
    </div>
  );
};

export const LabelInput = ({
  label,
  code,
  existing,
  onChange
}: {
  label: string;
  code: string;
  existing: boolean;
  onChange: (label: string) => void;
}) =>
  existing ? (
    <span>{label}</span>
  ) : (
    <Input
      size="sm"
      required
      maxLength={200}
      aria-label={t('modelProposals.nameOf', { item: code })}
      value={label}
      onChange={event => onChange(event.target.value)}
    />
  );
