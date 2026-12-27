import { Link } from '@tanstack/react-router';
import { sourceLabel } from '../attributes/AttributeSources';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './RuleEditorPage.module.css';
import type { PrecedenceNote } from './rulePrecedence';

const noteText = ({ attribute, kind, sources }: PrecedenceNote) => {
  const named = { name: attribute.label, sources: sources.map(sourceLabel).join(', ') };
  return {
    not_allowed: t('rules.precedenceNotAllowed', named),
    outranked: t('rules.precedenceOutranked', named),
    until_next_run: t('rules.precedenceUntilNextRun', named)
  }[kind];
};

/** Says under the choice of what to overwrite where source precedence stands in its way. */
export const RulePrecedenceNotes = ({ notes }: { notes: readonly PrecedenceNote[] }) => {
  const workspace = useWorkspaceId();
  return notes.map(note => (
    <p key={note.attribute.id} className={styles.note}>
      {noteText(note)}{' '}
      <Link
        to="/$workspace/attributes/$attributeId/edit"
        params={{ workspace, attributeId: note.attribute.id }}
      >
        {t('rules.precedenceShow')}
      </Link>
    </p>
  ));
};
