import { releaseCriteriaErrors } from '@hyllahq/api-types/releasesContract';
import { t } from '../i18n/i18n';

/** Why a planned release stopped, as its plan keeps it: a code, or a message of the server. */
export const publicationError = (error: string) => {
  if (error === 'stale_precheck') return t('channels.publicationChanged');
  if (error === 'target_changed') return t('channels.publicationTargetChanged');
  const code = releaseCriteriaErrors.find(known => known === error);
  return code === undefined ? t('channels.publicationJobError') : t(`channels.criteria_${code}`);
};
