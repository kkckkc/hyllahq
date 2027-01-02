import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { IgnoredWords } from './IgnoredWords';
import styles from './quality.module.css';
import { SpellCheckerSetting } from './SpellCheckerSetting';

/** How texts are spell-checked: with which checker, and the words it accepts. */
export const SpellingPage = () => {
  const canEdit = useCan('schema.edit');
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('quality.spelling')}
        subtitle={t('quality.spellingSubtitle')}
      />
      <SpellCheckerSetting canEdit={canEdit} />
      <IgnoredWords canEdit={canEdit} />
    </div>
  );
};
