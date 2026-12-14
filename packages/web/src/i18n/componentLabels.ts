import type { Labels } from '@hyllahq/components/LabelsProvider';
import { format, t } from './i18n';

/** The texts and number format of the shared components, in those of the user. */
export const componentLabels = (): Labels => ({
  commandPalette: t('components.commandPalette'),
  search: t('components.search'),
  results: t('components.results'),
  moveHint: t('components.moveHint'),
  openHint: t('components.openHint'),
  actionsHint: t('components.actionsHint'),
  open: t('components.open'),
  remove: item => t('components.remove', { item }),
  noResults: t('components.noResults'),
  dismiss: t('common.dismiss'),
  notifications: t('notifications.notifications'),
  optional: t('components.optional'),
  theme: t('components.theme'),
  lightTheme: t('components.lightTheme'),
  darkTheme: t('components.darkTheme'),
  systemTheme: t('components.systemTheme'),
  numberLocale: format().formatLocale
});
